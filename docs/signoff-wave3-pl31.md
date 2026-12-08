# Pharmacist Clinical Sign-Off Packet — Wave 3A — Legacy `PL 31` Reconciled to 2026 `PL 67` (9 Conditions)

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
| [ ] | [`pl31-gonorrhee-chlamydia`](#protocol-pl31-gonorrhee-chlamydia) | Infection à Chlamydia trachomatis ou Neisseria gonorrhoeae — TAP (PL 31 / PL 67) | `PL31` | 10 | 9 | 0 | 13 | 4 | 4 | `community-proposed` |
| [ ] | [`pl31-influenza-prophylaxie-contacts`](#protocol-pl31-influenza-prophylaxie-contacts) | Influenza — Prophylaxie post-exposition des contacts (PL 31 / PL 67) | `PL31` | 10 | 5 | 1 | 6 | 5 | 3 | `community-proposed` |
| [ ] | [`pl31-influenza-traitement-risque`](#protocol-pl31-influenza-traitement-risque) | Influenza — Traitement antiviral des patients à risque (PL 31 / PL 67) | `PL31` | 12 | 10 | 1 | 11 | 7 | 3 | `community-proposed` |
| [ ] | [`pl31-maladie-lyme-prophylaxie`](#protocol-pl31-maladie-lyme-prophylaxie) | Maladie de Lyme — Prophylaxie post-exposition (PL 31 / PL 67) | `PL31` | 11 | 5 | 1 | 7 | 3 | 4 | `community-proposed` |
| [ ] | [`pl31-nausees-vomissements`](#protocol-pl31-nausees-vomissements) | Nausées et vomissements (hors grossesse) (PL 31 / PL 67) | `PL31` | 13 | 11 | 0 | 8 | 5 | 5 | `community-proposed` |
| [ ] | [`pl31-salbutamol-urgence`](#protocol-pl31-salbutamol-urgence) | Salbutamol en situation d’urgence et crise respiratoire (PL 31 / PL 67) | `PL31` | 8 | 6 | 0 | 5 | 4 | 3 | `community-proposed` |
| [ ] | [`pl31-strep-test-prelevement`](#protocol-pl31-strep-test-prelevement) | Prélèvement de gorge et test rapide SGA — Triage pré-test (PL 31 / PL 67) | `PL31` | 11 | 5 | 1 | 8 | 3 | 4 | `community-proposed` |
| [ ] | [`pl31-vih-post-exposition`](#protocol-pl31-vih-post-exposition) | Prophylaxie postexposition au VIH — PPE (PL 31 / PL 67) | `PL31` | 10 | 8 | 0 | 10 | 3 | 5 | `community-proposed` |
| [ ] | [`pl31-zona`](#protocol-pl31-zona) | Zona — herpès zoster aigu (PL 31 / PL 67) | `PL31` | 12 | 10 | 0 | 7 | 7 | 5 | `community-proposed` |

---

## Detailed Clinical Review Worksheets

<a id="protocol-pl31-gonorrhee-chlamydia"></a>
### 1. `pl31-gonorrhee-chlamydia` — Infection à Chlamydia trachomatis ou Neisseria gonorrhoeae — TAP (PL 31 / PL 67)

*EN Title:* Chlamydia trachomatis & Neisseria gonorrhoeae — EPT / Partner Care (Bill 31 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl31-gonorrhee-chlamydia` |
| **Framework / Category** | `PL31` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | infectiologie, sante-sexuelle, sante-publique |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS GUO Chlamydia trachomatis / Neisseria gonorrhoeae (Sep 2024), INESSS PMN ITSS, INSPQ Traitement accéléré des partenaires (TAP) guidelines, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Démarche structurée pour la prise en charge de la chlamydia et de la gonorrhée selon l’INESSS et le Traitement accéléré des partenaires (TAP) de l’INSPQ sous la loi 31 / PL 67 : dépister AIP, ectopique, orchi-épididymite et gonococcémie (911), appliquer les limites du TAP (asymptomatique, >= 14 ans, hors grossesse/HARSAH/pharyngite), choisir doxycycline/azithromycine ou ceftriaxone/céfixime, imposer 7 j d’abstinence, dépistage ITSS/VIH et test de contrôle.
- **Summary (EN):** Structured pathway for INESSS Chlamydia/Gonorrhea therapy and Québec Expedited Partner Therapy (TAP/EPT) under Bill 31 / Bill 67: exclude PID, ectopic, epididymo-orchitis, and DGI (911); enforce TAP limits (asymptomatic partner, >= 14 yr, non-pregnant, non-GBMSM/pharyngeal); select doxycycline/azithromycin or ceftriaxone/cefixime; and ensure 7-day abstinence, STI/HIV testing, and test-of-cure rules.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers l’urgence en présence de douleur pelvienne/abdominale aiguë avec fièvre ou défense (atteinte inflammatoire pelvienne / abcès tubo-ovarien), suspicion de grossesse ectopique, douleur/œdème aigu du scrotum (orchi-épididymite / torsion) ou polyarthrite/ténosynovite/pustules fébriles (gonococcémie disséminée).
- **Info-Santé (811):** Orienter vers Info-Santé 811 ou les cliniques ITSS/SIDEP+ hors des heures d’ouverture pour localiser rapidement un dépistage TAAN/culture et une prise en charge clinique.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 31 (et le cadre consolidé du PL 67), le pharmacien peut prescrire un traitement épidémiologique dans le cadre du Traitement accéléré des partenaires (TAP) à un partenaire asymptomatique d’une personne atteinte d’infection confirmée à Chlamydia trachomatis ou Neisseria gonorrhoeae (sur présentation de l’ordonnance/avis TAP ou selon les modalités cliniques en vigueur).
- **Prérequis (`confirmed-index-sti-partner-exposed-60d`):** Partenaire sexuel (exposition <= 60 jours) d’un cas index ayant une infection confirmée à Chlamydia trachomatis ou Neisseria gonorrhoeae, âgé de 14 ans ou plus et strictement asymptomatique. *(réf: `inspq-tap-ept`)*
- **Prérequis (`screening-and-prevention-counseling`):** Orientation systématique vers un dépistage complet ITSS/VIH (TAAN urinaire/génital, syphilis, VIH) même en cas de TAP, et enseignement sur l’abstinence de 7 jours. *(réf: `inspq-tap-ept`)*
- **Exclusion légale (`symptomatic-partner-exclusion`):** Partenaire symptomatique (dysurie, écoulement urétral/vaginal, douleur pelvienne/testiculaire, rectite, pharyngite) : EXCLU du TAP; examen médical, TAAN/culture et traitement ciblé requis. *(réf: `inspq-tap-ept`)*
- **Exclusion légale (`under-14-or-pregnancy-or-assault`):** Âge < 14 ans, grossesse connue/soupçonnée ou contexte d’agression sexuelle/maltraitance : EXCLU du TAP autonome; évaluation médicale, dépistage complet et test de contrôle obligatoires. *(réf: `inspq-tap-ept`)*
- **Exclusion légale (`gbmsm-or-pharyngeal-gonorrhea-limit`):** Exposition pharyngée/rectale connue ou partenaire HARSAH : l’INSPQ privilégie fortement une consultation médicale avec prélèvements multi-sites et ceftriaxone 500 mg IM pour la gonorrhée (le céfixime oral étant sous-optimal au pharynx). *(réf: `inesss-guo-chlamydia-gono`)*

#### Red Flags (9)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `pid-ectopic-orchitis-dgi-911` | `urgent-911` | Suspicion d’AIP/abcès tubo-ovarien, grossesse ectopique, orchi-épididymite ou gonococcémie disséminée — urgence 911 / hôpital. | `inesss-guo-chlamydia-gono` |
| `symptomatic-excluded-from-tap` | `refer-md-same-day` | Personne symptomatique — exclue du TAP autonome; nécessite examen clinique, prélèvement TAAN/culture et évaluation d’AIP/LGV. | `inspq-tap-ept` |
| `pediatric-under-14-sti` | `refer-md-same-day` | Âge < 14 ans — exclu du TAP; évaluation pédiatrique, prélèvements et signalement/protection de la jeunesse requis. | `inspq-tap-ept` |
| `pregnancy-sti-excluded-tap` | `refer-md-same-day` | Grossesse : exclue du TAP autonome; proscrire la doxycycline, traiter par azithromycine 1 g PO (CT) / ceftriaxone 500 mg IM (NG) et faire un test de contrôle >= 3–4 sem. | `inesss-guo-chlamydia-gono` |
| `lactation-compatible-single-dose-caution` | `pharmacist-caution` | Allaitement : une dose unique d’azithromycine 1 g, de céfixime 800 mg ou de ceftriaxone 500 mg IM est compatible; préférer l’azithromycine 1 g à la doxycycline 7 j. | `inesss-guo-chlamydia-gono` |
| `cefixime-resistant-or-im-required` | `refer-md-same-day` | Résistance au céfixime ou ceftriaxone IM requise — hors portée du TAP oral; orienter le jour même vers une clinique ITSS/MD pour ceftriaxone 500 mg IM (ou administrer selon ordonnance). | `inesss-guo-chlamydia-gono` |
| `gbmsm-pharyngeal-or-assault` | `refer-md-72h` | Exposition pharyngée/rectale, HARSAH ou agression : consultation clinique avec prélèvements multi-sites et ceftriaxone IM privilégiée (le céfixime est sous-optimal au pharynx). | `inspq-tap-ept` |
| `severe-allergy-cephalosporin-qt` | `refer-md-same-day` | Allergie sévère aux céphalosporines ou contre-indication majeure — avis médical requis pour schéma alternatif (gentamicine/azithromycine ou désensibilisation). | `inesss-guo-chlamydia-gono` |
| `urgent-hiv-pep-72h-check` | `refer-md-same-day` | Exposition VIH < 72 h : amorcer ou référer d’urgence le jour même pour PPE VIH en plus de la prise en charge ITSS. | `opq-pl67` |

#### Decision Tree Outcomes (13)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 / Hôpital — AIP, ectopique, orchi-épididymite ou gonococcémie | Complications aiguës ou invasives nécessitant antibiothérapie parentérale, imagerie ou chirurgie d’urgence. | `inesss-guo-chlamydia-gono` |
| 15 | `refer-md-same-day` | Urgence le jour même : exposition VIH < 72 h (PPE prioritaire + dépistage/soins ITSS) | Une exposition VIH datant de < 72 h constitue une urgence temps-dépendante (dose 1 idéale < 2–4 h) : amorcer la trousse PPE ou référer d’urgence le jour même sans retard, parallèlement à la prise en charge ITSS. | `opq-pl67` |
| 20 | `refer-md-same-day` | Référence médicale le jour même (symptômes, grossesse, < 14 ans ou allergie sévère) | Hors champ du TAP autonome : exige un examen clinique, prélèvements TAAN/culture et adaptation sécuritaire (éviter doxycycline en grossesse). | `inspq-tap-ept` |
| 25 | `refer-md-same-day` | TAP oral contre-indiqué (résistance céfixime / ceftriaxone IM requise) — référence le jour même | Sous TAP autonome, seul le céfixime 800 mg PO est prescrit pour la gonorrhée : si résistance/intolérance au céfixime ou indication de ceftriaxone 500 mg IM, référer le jour même en clinique ITSS/MD. | `inesss-guo-chlamydia-gono` |
| 30 | `refer-md-72h` | Orientation clinique prioritaire (exposition pharyngée/rectale ou HARSAH) | Risque accru d’échec au pharynx sous céfixime, de LGV ou de co-infections VIH/syphilis; privilégier prélèvements multi-sites et ceftriaxone 500 mg IM. | `inspq-tap-ept` |
| 40 | `initiate-therapy` | TAP oral gonorrhée urogénitale : céfixime 800 mg PO x 1 + doxycycline 100 mg BID x 7 j (ou azithromycine si allaitement) | Partenaire asymptomatique urogénital admissible au TAP (céfixime utilisable, sans exposition pharyngée/HARSAH/VIH < 72 h) : prescrire le schéma oral TAP céfixime 800 mg PO x 1 + doxycycline 100 mg BID x 7 j (azithromycine 1 g si allaitement), abstinence 7 j et dépistage ITSS. | `inspq-tap-ept` |
| 42 | `initiate-therapy` | TAP oral gonorrhée (doxycycline évitée) : céfixime 800 mg PO x 1 + azithromycine 1 g PO x 1 | Partenaire asymptomatique urogénital admissible au TAP avec allergie/évitement de la doxycycline : prescrire céfixime 800 mg PO x 1 + azithromycine 1 g PO x 1 (compatible allaitement), abstinence 7 j, dépistage ITSS/VIH et test de contrôle. | `inspq-tap-ept` |
| 44 | `initiate-therapy` | Cas index gonorrhée (Rx/protocole) : ceftriaxone 500 mg IM x 1 + doxycycline 100 mg BID x 7 j | Cas index confirmé avec ordonnance/protocole actif : délivrer ceftriaxone 500 mg IM x 1 + co-traitement chlamydia par doxycycline 100 mg BID x 7 j (azithromycine 1 g si allaitement), abstinence 7 j et notification des partenaires (60 j). | `inesss-guo-chlamydia-gono` |
| 46 | `initiate-therapy` | Cas index gonorrhée (doxycycline évitée) : ceftriaxone 500 mg IM x 1 + azithromycine 1 g PO x 1 | Cas index confirmé avec allergie/évitement de la doxycycline : délivrer ceftriaxone 500 mg IM x 1 + azithromycine 1 g PO x 1, assurer l’abstinence 7 j, le test de contrôle si indiqué et la notification des partenaires. | `inesss-guo-chlamydia-gono` |
| 49 | `initiate-therapy` | Chlamydia en allaitement : azithromycine 1 g PO x 1 (compatible allaitement) | Chez la patiente qui allaite (>= 14 ans, non enceinte, hors VIH < 72 h), l’azithromycine 1 g PO en dose unique est compatible avec l’allaitement et préférée à 7 j de doxycycline; maintenir abstinence 7 j et dépistage ITSS/VIH. | `inesss-guo-chlamydia-gono` |
| 50 | `initiate-therapy` | Traiter chlamydia : doxycycline 100 mg PO BID x 7 j (1re intention INESSS) | Partenaire asymptomatique (>= 14 ans, non enceinte) ou cas index chlamydia sans allergie tétracycline ni VIH < 72 h : doxycycline 100 mg PO BID x 7 j en 1re intention INESSS, abstinence 7 j et dépistage ITSS/VIH. | `inesss-guo-chlamydia-gono` |
| 52 | `initiate-therapy` | Traiter chlamydia (doxycycline évitée) : azithromycine 1 g PO x 1 dose unique | Allergie aux tétracyclines ou enjeu majeur d’adhésion à 7 j (>= 14 ans, non enceinte, hors VIH < 72 h) : prescrire azithromycine 1 g PO en dose unique avec abstinence 7 j, dépistage ITSS/VIH et suivi/TDC selon indication. | `inesss-guo-chlamydia-gono` |
| 90 | `test-then-treat` | Compléter le dépistage clinique ITSS (symptômes, pathogène, grossesse, âge) avant traitement | Confirmer la documentation du cas index, l’absence de symptômes/grossesse et l’âge (>= 14 ans), ou orienter vers une clinique ITSS pour TAAN urinaire/génital, syphilis et VIH. | `inspq-tap-ept` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Doxycycline` | PO | 100 mg PO BID (aux 12 heures) avec un grand verre d’eau | 7 jours | 1er choix INESSS hors grossesse (supérieur au niveau rectal et sans pression de résistance macrolide). CONTRE-INDIQUÉ en grossesse. Rester debout >= 30 min (œsophagite), espacer de 2 h avec Ca/Fe/Mg/Zn/antiacides et protéger contre les UV. | `inesss-guo-chlamydia-gono` |
| `special-population` | pregnancy | `Azithromycin` | PO | 1 g PO en dose unique (grossesse, contre-indication à la doxycycline ou enjeu majeur d’adhésion) | 1 dose unique | Schéma privilégié durant la grossesse (avec test de contrôle obligatoire >= 3–4 sem. post-traitement). Vérifier le risque d’allongement du QT et les interactions CYP3A4/P-gp (warfarine, statines, antiarythmiques). | `inesss-guo-chlamydia-gono` |
| `first-line` | all | `Ceftriaxone` | IM | 500 mg IM en dose unique (+ doxycycline 100 mg PO BID x 7 j ou azithromycine 1 g PO x 1 si co-infection chlamydia non exclue) | 1 dose unique IM (+ 7 j si doxycycline associée) | Traitement de premier choix INESSS pour toute gonorrhée (urogénitale, rectale et surtout pharyngée); sécuritaire en grossesse (associer azithromycine 1 g plutôt que doxycycline si enceinte). Diluer dans lidocaïne 1 % pour confort IM si admissible. | `inesss-guo-chlamydia-gono` |
| `second-line` | adult | `Cefixime` | PO | 800 mg PO en dose unique (+ co-traitement chlamydia par doxycycline 100 mg BID x 7 j ou azithromycine selon protocole INESSS/TAP) | 1 dose unique PO | Réservé aux infections urogénitales non compliquées ou au TAP lorsque la ceftriaxone IM est impossible; efficacité insuffisante en atteinte pharyngée (référer pour ceftriaxone IM ou test de contrôle). Éviter si allergie grave aux bêta-lactamines. | `inspq-tap-ept` |

#### Follow-Up Plan (2)

- **Test de contrôle (TDC) si indiqué (3–7 j culture / >= 3–4 sem. TAAN):** Non requis d’emblée pour chlamydia urogénitale/rectale non enceinte traitée par doxycycline; OBLIGATOIRE en grossesse (>= 3–4 sem. TAAN), gonorrhée pharyngée/compliquée, schéma alternatif, non-adhésion ou symptômes persistants. *Si non amélioré:* Référer rapidement vers un médecin ou une clinique ITSS pour culture/antibiogramme et recherche de réinfection ou de souche résistante. *(réf: `inesss-guo-chlamydia-gono`)*
- **3 à 6 mois après le traitement (dépistage de réinfection):** Répéter systématiquement le dépistage TAAN pour chlamydia et gonorrhée en raison du taux élevé de réinfection. *Si non amélioré:* Retraiter le patient et ses partenaires, vérifier les barrières préventives et offrir la vaccination VHA/VHB/VPH (PIQ) ou la PrEP VIH si risque continu. *(réf: `inesss-pmn-itss`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-guo-chlamydia-gono` | `INESSS` | `2024-09-01` | [Guide d’usage optimal — Traitement pharmacologique des ITSS : Infection confirmée à Chlamydia trachomatis ou à Neisseria gonorrhoeae](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Outils/Guides_ITSS/Guide_ITSS-Chlamydia_gonorrhoeae.pdf) |
| `inesss-pmn-itss` | `INESSS` | `2024-09-01` | [Protocole médical national — Traitement d’une infection à Chlamydia trachomatis ou à Neisseria gonorrhoeae chez une personne asymptomatique](https://www.inesss.qc.ca/thematiques/medicaments/protocoles-medicaux-nationaux-et-ordonnances-associees/chlamydia-et-gonorrhoeae.html) |
| `inspq-tap-ept` | `INSPQ` | `2023-01-01` | [Traitement accéléré des partenaires (TAP) — Chlamydia trachomatis et Neisseria gonorrhoeae](https://www.inspq.qc.ca/espace-itss/traitement-accelere-des-partenaires-tap-de-personnes-atteintes-d-infection-chlamydia-trachomatis-ou-neisseria-gonorrhoeae) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl31-gonorrhee-chlamydia

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl31-gonorrhee-chlamydia --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl31-influenza-prophylaxie-contacts"></a>
### 2. `pl31-influenza-prophylaxie-contacts` — Influenza — Prophylaxie post-exposition des contacts (PL 31 / PL 67)

*EN Title:* Influenza — Post-Exposure Prophylaxis of Contacts (Bill 31 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl31-influenza-prophylaxie-contacts` |
| **Framework / Category** | `PL31` / `prevention-prophylaxis` |
| **Clinical Domains** | infectiologie, prevention, soins-primaires, geriatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS influenza prophylaxis and treatment optimal use guide (2025 update), CDC influenza antiviral summary for clinicians, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Démarche structurée de prophylaxie post-exposition de l’influenza chez les contacts étroits asymptomatiques à haut risque de complications : exclusion formelle de tout symptôme grippal actif (orienter vers le protocole traitement), fenêtre <= 48 h, ajustement rénal de l’oseltamivir (ClCr 31–60 et 10–30 mL/min) et précautions bronchospastiques du zanamivir.
- **Summary (EN):** Structured influenza post-exposure prophylaxis pathway for asymptomatic high-risk close contacts: excludes active flu-like symptoms (route to treatment protocol instead), verifies <= 48 h exposure window, applies renal oseltamivir adjustments (CrCl 31–60 and 10–30 mL/min), and screens bronchospasm risk for zanamivir.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence si la personne exposée présente déjà une détresse respiratoire, une cyanose, une confusion, une douleur thoracique ou une déshydratation sévère.
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture en l’absence de drapeau rouge vital ou pour surveiller l’apparition de symptômes nécessitant un passage au protocole thérapeutique.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 31 et le cadre élargi du projet de loi 67 (OPQ), le pharmacien peut évaluer un contact étroit asymptomatique à risque élevé de complications grippales et amorcer une chimioprophylaxie antivirale ciblée dans les 48 heures suivant l’exposition.
- **Prérequis (`asymptomatic-contact-confirmed`):** Contact étroit totalement asymptomatique (absence de fièvre >= 38 °C, toux aiguë ou syndrome d’allure grippale) afin d’éviter une sous-dosing thérapeutique. *(réf: `inesss-influenza`)*
- **Prérequis (`exposure-within-48h-or-outbreak`):** Exposition significative (contact rapproché avec cas confirmé ou éclosion active en CHSLD) survenue depuis 48 heures ou moins. *(réf: `cdc-flu-antivirals`)*
- **Prérequis (`high-risk-complication-profile`):** Présence d’un facteur de vulnérabilité reconnu (grossesse/<= 4 sem. post-partum, >= 65 ans, maladie chronique, immunosuppression ou résidence en CHSLD). *(réf: `inesss-influenza`)*
- **Exclusion légale (`already-symptomatic-switch-treatment`):** Contact déjà fébrile ou symptomatique : exclure formellement la prophylaxie et basculer immédiatement vers le protocole de traitement de l’influenza. *(réf: `inesss-influenza`)*
- **Exclusion légale (`exposure-beyond-48h`):** Dernier contact isolé remontant à plus de 48 heures hors éclosion en milieu de soins : chimioprophylaxie non indiquée; privilégier la surveillance clinique. *(réf: `cdc-flu-antivirals`)*
- **Exclusion légale (`infant-under-3-months-or-esrd`):** Nourrisson de moins de 3 mois (ou < 1 an hors avis médical) et insuffisance rénale terminale (ClCr < 10 mL/min / dialyse) : orientation médicale requise. *(réf: `cdc-flu-antivirals`)*

#### Red Flags (5)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `vital-respiratory-decompensation` | `urgent-911` | Détresse respiratoire, cyanose, confusion ou instabilité — appeler le 911 ou orienter d’urgence. | `inesss-influenza` |
| `symptomatic-onset-not-prophylaxis` | `refer-md-same-day` | Symptômes ou fièvre déjà présents : ne pas amorcer de prophylaxie; basculer vers le protocole de traitement de l’influenza ou référer le jour même. | `inesss-influenza` |
| `end-stage-renal-prophylaxis` | `refer-md-same-day` | ClCr < 10 mL/min ou dialyse — ajustement spécialisé requis par médecin ou néphrologue. | `cdc-flu-antivirals` |
| `infant-under-1-year-prophylaxis` | `refer-md-same-day` | Nourrisson de moins de 1 an — évaluation médicale requise (prophylaxie déconseillée < 3 mois). | `cdc-flu-antivirals` |
| `zanamivir-airway-caution` | `pharmacist-caution` | Asthme ou MPOC présent — éviter le zanamivir inhalé (risque de bronchospasme grave); privilégier l’oseltamivir. | `cdc-flu-antivirals` |

#### Clinical Calculators (1)

- **`influenza-contact-vulnerability` — Indice de vulnérabilité post-exposition à l’influenza** (5 items, 2 risk bands) *(réf: `inesss-influenza`)*

#### Decision Tree Outcomes (6)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 immédiate | Signes de détresse respiratoire, hypoxie ou atteinte neurologique chez la personne exposée. | `inesss-influenza` |
| 20 | `refer-md-same-day` | Exclure la prophylaxie — bascule vers traitement ou avis médical | Si des symptômes grippaux sont déjà apparus, administrer une dose thérapeutique (protocole traitement) plutôt qu’une prophylaxie; référer les nourrissons < 1 an ou ClCr < 10 mL/min. | `inesss-influenza` |
| 30 | `observation-supportive` | Délai > 48 h hors éclosion en CHSLD — surveillance active sans prophylaxie | Au-delà de 48 heures après le dernier contact isolé hors éclosion en CHSLD (y compris contact familial d’hôte immunodéprimé), la chimioprophylaxie n’est plus indiquée; surveiller les symptômes pour traiter tôt. | `cdc-flu-antivirals` |
| 35 | `test-then-treat` | Vérifier la ClCr avant d’amorcer la prophylaxie à l’oseltamivir | Fonction rénale inconnue : vérifier la créatinine sérique/ClCr au dossier ou prescrire un bilan avant d’amorcer l’oseltamivir (ajustement requis si ClCr <= 60 mL/min; référence si < 10 mL/min). | `inesss-influenza` |
| 40 | `initiate-therapy` | Amorcer la prophylaxie antivirale (oseltamivir selon ClCr ou zanamivir) | Contact asymptomatique (>= 1 an) à haut risque, ClCr vérifiée (>= 10 mL/min) et exposition <= 48 h (ou éclosion active en CHSLD même > 48 h). | `inesss-influenza` |
| 90 | `observation-supportive` | Contact à faible risque — mesures préventives et surveillance | Absence de critère de haut risque de complications grippales; la prophylaxie antivirale systématique n’est pas requise. | `inesss-influenza` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Oseltamivir` | PO | 75 mg PO DIE (avec aliments si nausées) | 7 à 10 jours (ou durée de l’éclosion en CHSLD, min. 14 jours) | Option privilégiée durant la grossesse et l’allaitement; vérifier ClCr avant d’amorcer. | `inesss-influenza` |
| `special-population` | renal-adjusted | `Oseltamivir` | PO | ClCr 31–60 mL/min : 30 mg PO DIE | 7 à 10 jours | Réduction posologique obligatoire pour éviter l’accumulation du carboxylate d’oseltamivir. | `inesss-influenza` |
| `special-population` | renal-adjusted | `Oseltamivir` | PO | ClCr 10–30 mL/min : 30 mg PO aux 48 heures (q2j) | 7 à 10 jours | Remettre un calendrier visuel des jours de prise; si ClCr < 10 mL/min, référer au médecin. | `inesss-influenza` |
| `first-line` | pediatric | `Oseltamivir` | PO | >= 1 an : <= 15 kg : 30 mg DIE; > 15–23 kg : 45 mg DIE; > 23–40 kg : 60 mg DIE; > 40 kg : 75 mg DIE (3–11 mois : 3 mg/kg DIE sur avis médical) | 7 à 10 jours | Non recommandé de routine chez < 3 mois; utiliser seringue orale calibrée en mL pour la suspension 6 mg/mL. | `cdc-flu-antivirals` |
| `second-line` | all | `Zanamivir` | Inhalation | 10 mg (2 inhalations de 5 mg) par inhalation DIE (>= 5 ans) | 7 à 10 jours (ou 28 jours en éclosion institutionnelle) | ÉVITER en asthme, MPOC ou maladie bronchospastique (risque de bronchospasme fatal) et allergie sévère aux protéines du lait (lactose). | `cdc-flu-antivirals` |

#### Follow-Up Plan (1)

- **Pendant toute la durée (7 à 10 jours):** Maintien d’un état asymptomatique et tolérance gastro-intestinale adéquate. *Si non amélioré:* Si fièvre ou symptômes grippaux surviennent sous prophylaxie, consulter rapidement pour passer à une posologie thérapeutique (BID x 5 j) et exclure une surinfection. *(réf: `inesss-influenza`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-influenza` | `INESSS` | `2025-02-01` | [Traitement et prophylaxie de l’influenza chez l’enfant et l’adulte](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Outils/COVID19/Guide_Influenza_enfant_adulte_web_FR.pdf) |
| `cdc-flu-antivirals` | `CDC` | `2026-03-10` | [Influenza Antiviral Medications: Summary for Clinicians](https://www.cdc.gov/flu/hcp/antivirals/summary-clinicians.html) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl31-influenza-prophylaxie-contacts

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl31-influenza-prophylaxie-contacts --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl31-influenza-traitement-risque"></a>
### 3. `pl31-influenza-traitement-risque` — Influenza — Traitement antiviral des patients à risque (PL 31 / PL 67)

*EN Title:* Influenza — Antiviral Treatment of High-Risk Patients (Bill 31 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl31-influenza-traitement-risque` |
| **Framework / Category** | `PL31` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | infectiologie, pneumologie, soins-primaires, pediatrie, geriatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS influenza treatment and prophylaxis optimal use guide (2025 update), CDC influenza antiviral summary for clinicians, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Algorithme de triage et de traitement antiviral précoce de l’influenza chez les personnes à risque de complications : repérage 911 (insuffisance respiratoire, hypoxie, cyanose, altération neurologique, déshydratation grave, pneumonie bactérienne biphasique), fenêtre <= 48 h, sécurité en grossesse (oseltamivir privilégié), posologie pédiatrique >= 14 j et ajustements ClCr 31–60 et 10–30 mL/min.
- **Summary (EN):** Clinical triage and early antiviral treatment pathway for high-risk influenza: screens 911 red flags (respiratory failure, hypoxia, cyanosis, altered mental status, severe dehydration, biphasic bacterial pneumonia), enforces <= 48 h window, prioritizes oseltamivir in pregnancy, covers pediatric dosing >= 14 d and CrCl 31–60 / 10–30 mL/min renal rules.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers l’urgence en présence de détresse respiratoire, SpO2 < 92 % ou cyanose, confusion/léthargie, déshydratation sévère/hypotension ou rechute biphasique fébrile évoquant une pneumonie bactérienne secondaire.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour suivi infirmier hors des heures d’ouverture en l’absence de signe de gravité, avec consignes strictes de retour si essoufflement ou fièvre persistante.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 31 et la modernisation du projet de loi 67, le pharmacien évalue les syndromes d’allure grippale en période de circulation virale, exclut les urgences vitales et amorce l’antiviral oral chez le patient à risque admissible dans les 48 heures suivant le début des symptômes.
- **Prérequis (`ili-presentation-high-risk`):** Tableau clinique compatible (fièvre ou frissons aigus, toux, myalgies, asthénie en période grippale) chez un patient présentant au moins un critère de vulnérabilité. *(réf: `inesss-influenza`)*
- **Prérequis (`symptom-onset-within-48h`):** Début des symptômes <= 48 heures pour l’amorce ambulatoire autonome optimale (ou orientation médicale rapide si tableau grave/évolutif au-delà de 48 h). *(réf: `cdc-flu-antivirals`)*
- **Prérequis (`renal-and-weight-verified`):** Fonction rénale (ClCr) documentée pour l’adulte à risque d’insuffisance rénale et poids exact mesuré chez l’enfant. *(réf: `inesss-influenza`)*
- **Exclusion légale (`severe-progressive-or-biphasic`):** Insuffisance respiratoire, hypoxie, pneumonie bactérienne secondaire suspectée (rechute fébrile biphasique) ou maladie progressive nécessitant une hospitalisation -> urgence 911. *(réf: `cdc-flu-antivirals`)*
- **Exclusion légale (`neonate-or-esrd-dialysis`):** Nouveau-né < 14 jours ou nourrisson < 1 an hors suivi médical direct, ainsi que ClCr < 10 mL/min / hémodialyse nécessitant un avis médical. *(réf: `cdc-flu-antivirals`)*
- **Exclusion légale (`onset-over-48h-mild-uncomplicated`):** Symptômes évoluant depuis > 48 h chez un patient ambulatoire stable ou sans facteur de haut risque : antiviral non indiqué de routine (soins de soutien ou avis médical si déclin). *(réf: `inesss-influenza`)*

#### Red Flags (10)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `respiratory-failure-or-shock` | `urgent-911` | Insuffisance respiratoire, hypoxie, cyanose, confusion ou déshydratation sévère — urgence 911 immédiate. | `cdc-flu-antivirals` |
| `biphasic-secondary-bacterial-pneumonia` | `urgent-911` | Rechute biphasique évoquant une surinfection bactérienne (pneumonie secondaire) — évaluation d’urgence requise. | `inesss-influenza` |
| `severe-progressive-beyond-48h` | `refer-md-same-day` | Maladie sévère ou progressive malgré > 48 h — évaluation médicale urgente le jour même pour traitement antiviral et soutien. | `cdc-flu-antivirals` |
| `neonate-under-14-days` | `refer-md-same-day` | Nouveau-né < 14 jours fébrile — évaluation pédiatrique urgente obligatoire. | `cdc-flu-antivirals` |
| `infant-lt-1yr-no-md-oversight` | `refer-md-same-day` | Nourrisson < 1 an sans suivi médical direct confirmé — évaluation pédiatrique le jour même. | `cdc-flu-antivirals` |
| `both-antivirals-allergy` | `refer-md-same-day` | Allergie à l’oseltamivir et au zanamivir — orientation médicale le jour même pour alternative antivirale. | `cdc-flu-antivirals` |
| `oseltamivir-allergy-caution` | `pharmacist-caution` | Allergie à l’oseltamivir : envisager le zanamivir uniquement si >= 7 ans, sans asthme/MPOC et sans allergie au lait; sinon référer. | `cdc-flu-antivirals` |
| `zanamivir-under-7-caution` | `pharmacist-caution` | Enfant < 7 ans : le zanamivir inhalé pour traitement est homologué uniquement à >= 7 ans. | `cdc-flu-antivirals` |
| `esrd-dialysis-renal-consult` | `refer-md-same-day` | ClCr < 10 mL/min ou dialyse — coordination médicale/néphrologique requise pour ajustement thérapeutique. | `inesss-influenza` |
| `zanamivir-bronchospasm-risk` | `pharmacist-caution` | Asthme ou MPOC — éviter le zanamivir inhalé (risque de bronchospasme grave); privilégier l’oseltamivir oral. | `cdc-flu-antivirals` |

#### Clinical Calculators (1)

- **`influenza-treatment-risk-score` — Stratification du risque de complications grippales** (4 items, 2 risk bands) *(réf: `inesss-influenza`)*

#### Decision Tree Outcomes (11)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 — détresse vitale ou pneumonie biphasique | Signes d’hypoxie, d’insuffisance respiratoire, d’atteinte neurologique ou de surinfection bactérienne sévère. | `cdc-flu-antivirals` |
| 20 | `refer-md-same-day` | Référence médicale le jour même | Tableau progressif/sévère > 48 h, nouveau-né < 14 jours ou ClCr < 10 mL/min exigeant une prise en charge médicale. | `inesss-influenza` |
| 22 | `refer-md-same-day` | Référence médicale — allergie à l’oseltamivir et zanamivir contre-indiqué (< 7 ans ou asthme/MPOC) | L’allergie à l’oseltamivir empêche son emploi, et le zanamivir inhalé est contre-indiqué si < 7 ans ou en présence d’asthme/MPOC. | `cdc-flu-antivirals` |
| 25 | `initiate-therapy` | Amorcer le zanamivir inhalé (allergie à l’oseltamivir, >= 7 ans sans asthme/MPOC) | Patient à risque (>= 7 ans) <= 48 h allergique à l’oseltamivir, sans asthme ni MPOC (aucun ajustement rénal requis pour le zanamivir). | `cdc-flu-antivirals` |
| 26 | `refer-md-same-day` | Référence médicale — allergie à l’oseltamivir (éligibilité zanamivir non confirmée) | En cas d’allergie à l’oseltamivir sans confirmation >= 7 ans et absence d’asthme/MPOC, orienter le jour même vers le médecin. | `cdc-flu-antivirals` |
| 27 | `observation-supportive` | Consultation stable > 48 h — soins de soutien et surveillance | Patient >= 1 an sans progression sévère consultant > 48 h après le début des symptômes : privilégier hydratation, antipyrétiques sécuritaires et consignes de retour. | `inesss-influenza` |
| 28 | `test-then-treat` | Vérifier la ClCr avant d’amorcer l’oseltamivir | ClCr inconnue chez un patient à haut risque : vérifier la créatinine/ClCr ou prescrire un bilan rénal avant de remettre l’oseltamivir (ajustement si ClCr <= 60 mL/min). | `inesss-influenza` |
| 30 | `initiate-therapy` | Amorcer l’antiviral ciblé (oseltamivir ajusté ou zanamivir) | Patient >= 1 an à haut risque (incluant grossesse) <= 48 h avec ClCr vérifiée (>= 10 mL/min), sans allergie ni exclusion. | `inesss-influenza` |
| 31 | `initiate-therapy` | Amorcer l’oseltamivir pédiatrique (14 j–11 mois sous supervision médicale confirmée) | Nourrisson de 14 jours à 11 mois <= 48 h avec supervision médicale directe confirmée et fonction rénale vérifiée : oseltamivir 3 mg/kg/dose BID avec seringue en mL. | `cdc-flu-antivirals` |
| 35 | `refer-md-same-day` | Référence pédiatrique le jour même (nourrisson < 1 an sans encadrement MD confirmé) | Chez tout nourrisson < 1 an sans confirmation d’âge >= 14 jours et de supervision médicale directe, orienter le jour même vers le pédiatre ou l’urgence. | `cdc-flu-antivirals` |
| 90 | `observation-supportive` | Soins de soutien et consignes d’isolement / retour | Patient à faible risque ou consultation stable > 48 h : hydratation, antipyrétiques sécuritaires (éviter AAS < 18 ans) et surveillance. | `inesss-influenza` |

#### Therapeutic Regimens (7)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Oseltamivir` | PO | 75 mg PO BID (avec nourriture pour réduire les nausées) | 5 jours | Vérifier la ClCr avant la remise; premier choix chez l’adulte à risque. | `inesss-influenza` |
| `first-line` | pregnancy | `Oseltamivir` | PO | 75 mg PO BID (tout trimestre et <= 4 sem. post-partum) | 5 jours | Antiviral privilégié en grossesse (meilleures données d’innocuité); traiter dès que possible. | `cdc-flu-antivirals` |
| `special-population` | renal-adjusted | `Oseltamivir` | PO | ClCr 31–60 mL/min : 30 mg PO BID | 5 jours | Ajustement rénal requis par l’INESSS et le CDC. | `inesss-influenza` |
| `special-population` | renal-adjusted | `Oseltamivir` | PO | ClCr 10–30 mL/min : 30 mg PO DIE | 5 jours | Si ClCr < 10 mL/min ou hémodialyse, obtenir une ordonnance néphrologique ciblée. | `inesss-influenza` |
| `first-line` | pediatric | `Oseltamivir` | PO | 14 j–11 mois : 3 mg/kg/dose BID; >= 1 an : <= 15 kg 30 mg BID, > 15–23 kg 45 mg BID, > 23–40 kg 60 mg BID, > 40 kg 75 mg BID | 5 jours | Fournir seringue orale en mL (6 mg/mL) et confirmer suivi médical si < 1 an; éviter AAS < 18 ans (syndrome de Reye). | `cdc-flu-antivirals` |
| `second-line` | all | `Zanamivir` | Inhalation | 10 mg (2 inhalations de 5 mg) par inhalation BID (>= 7 ans) | 5 jours | ÉVITER en asthme ou MPOC (risque de bronchospasme grave) et allergie aux protéines du lait; aucun ajustement rénal requis. | `cdc-flu-antivirals` |
| `supportive` | all | `Acetaminophen` | PO | Acétaminophène (ou ibuprofène si bien hydraté et sans CI) pour fièvre et myalgies; proscrire l’AAS < 18 ans. | Selon les symptômes | — | `inesss-influenza` |

#### Follow-Up Plan (1)

- **48 à 72 heures:** Baisse de la fièvre (sans antipyrétique >= 24 h), tolérance orale adéquate et respiration confortable. *Si non amélioré:* Consulter immédiatement un médecin ou l’urgence (911 si détresse) en cas d’aggravation, de fièvre persistante > 72 h ou de rechute biphasique. *(réf: `inesss-influenza`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-influenza` | `INESSS` | `2025-02-01` | [Traitement et prophylaxie de l’influenza chez l’enfant et l’adulte](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Outils/COVID19/Guide_Influenza_enfant_adulte_web_FR.pdf) |
| `cdc-flu-antivirals` | `CDC` | `2026-03-10` | [Influenza Antiviral Medications: Summary for Clinicians](https://www.cdc.gov/flu/hcp/antivirals/summary-clinicians.html) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl31-influenza-traitement-risque

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl31-influenza-traitement-risque --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl31-maladie-lyme-prophylaxie"></a>
### 4. `pl31-maladie-lyme-prophylaxie` — Maladie de Lyme — Prophylaxie post-exposition (PL 31 / PL 67)

*EN Title:* Lyme Disease — Post-Exposure Prophylaxis (Bill 31 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl31-maladie-lyme-prophylaxie` |
| **Framework / Category** | `PL31` / `prevention-prophylaxis` |
| **Clinical Domains** | infectiologie, prevention, dermatologie, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS Lyme PEP national medical protocol, MSSS post-tick-bite risk guidance, INSPQ Lyme surveillance resources, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Démarche structurée pour évaluer une piqûre de tique à pattes noires (Ixodes scapularis), dépister les signes d’infection active ou disséminée (cardite, neuroborréliose, érythème migrant), vérifier les 5 critères INESSS/MSSS de prophylaxie post-exposition (PPE) et prescrire la doxycycline en dose unique ou assurer une surveillance de 30 jours.
- **Summary (EN):** Structured pathway to evaluate a blacklegged tick (Ixodes scapularis) bite, screen for active or disseminated Lyme disease (carditis, neuroborreliosis, erythema migrans), verify all 5 INESSS/MSSS post-exposure prophylaxis (PEP) criteria, and prescribe single-dose doxycycline or initiate 30-day clinical monitoring.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en présence de syncope, étourdissements, palpitations ou douleur thoracique (cardite de Lyme / bloc AV), de paralysie faciale, raideur de nuque, céphalée sévère ou confusion (neuroborréliose / méningite).
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture en l’absence de drapeau rouge vital ou pour un accompagnement sur le retrait de tique et la surveillance des symptômes sur 30 jours.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 31 et le cadre élargi du projet de loi 67 (OPQ), le pharmacien peut évaluer un patient asymptomatique après une piqûre de tique et prescrire une dose unique de doxycycline en prophylaxie post-exposition lorsque les 5 critères de l’INESSS et du MSSS sont tous réunis.
- **Prérequis (`five-inesss-msss-pep-criteria`):** Les 5 critères INESSS/MSSS réunis : tique Ixodes scapularis identifiée, piqûre en zone endémique/visée par la PPE, attachement >= 24 heures, retrait depuis <= 72 heures et aucune contre-indication à la doxycycline. *(réf: `inesss-pmn-lyme`)*
- **Prérequis (`asymptomatic-no-erythema-migrans`):** Patient totalement asymptomatique (absence d’érythème migrant >= 5 cm ou de symptômes pseudo-grippaux/systémiques évoquant une infection déjà installée). *(réf: `msss-lyme-ppe`)*
- **Exclusion légale (`active-erythema-migrans-or-disseminated-lyme`):** Présence d’un érythème migrant (>= 5 cm) ou de manifestations systémiques/disséminées (cardite, atteinte neurologique ou articulaire) : ne JAMAIS donner de dose unique PPE; référer pour traitement complet. *(réf: `inesss-pmn-lyme`)*
- **Exclusion légale (`pregnancy-or-tetracycline-allergy`):** Grossesse ou allergie à la doxycycline/tétracyclines : ne pas prescrire de doxycycline ni d’antibiotique de remplacement en PPE; surveillance 30 jours. (L’allaitement est compatible avec la dose unique de doxycycline après discussion éclairée.) *(réf: `inesss-pmn-lyme`)*
- **Exclusion légale (`missed-criteria-or-over-72h`):** Tique non-Ixodes, secteur hors zone à risque, attachement < 24 heures ou délai > 72 heures après le retrait : la PPE n’est pas indiquée. *(réf: `msss-lyme-ppe`)*

#### Red Flags (5)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `lyme-carditis-or-neuroborreliosis-911` | `urgent-911` | Signes de cardite de Lyme (bloc AV, syncope, palpitations), neuroborréliose ou méningite (paralysie faciale, raideur de nuque, confusion) — urgence 911 immédiate. | `inspq-lyme` |
| `active-erythema-migrans-or-systemic` | `refer-md-same-day` | Érythème migrant (>= 5 cm) ou syndrome fébrile/systémique actif : ne JAMAIS prescrire une dose unique PPE; référer le jour même pour antibiothérapie curative complète. | `inesss-pmn-lyme` |
| `pregnancy-doxycycline-contraindicated` | `pharmacist-caution` | Grossesse : doxycycline contre-indiquée en PPE; ne pas substituer par un autre antibiotique en dose unique. Surveillance active de 30 jours et consultation médicale rapide si symptômes. | `inesss-pmn-lyme` |
| `lactation-doxycycline-caution` | `pharmacist-caution` | Allaitement : selon le PMN de l’INESSS, la doxycycline PPE en dose unique EST compatible avec l’allaitement après discussion éclairée (aucune interruption requise; surveiller le nourrisson). | `inesss-pmn-lyme` |
| `doxycycline-allergy-precaution` | `pharmacist-caution` | Allergie ou contre-indication à la doxycycline : aucune antibioprophylaxie de remplacement n’est validée en PPE; assurer une surveillance clinique sur 30 jours. | `inesss-pmn-lyme` |

#### Clinical Calculators (1)

- **`inesss-lyme-pep-5-criteria` — Grille des 5 critères INESSS / MSSS de prophylaxie post-exposition (Lyme)** (5 items, 2 risk bands) *(réf: `inesss-pmn-lyme`)*

#### Decision Tree Outcomes (7)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate 911 — cardite ou neuroborréliose de Lyme suspectée | Signes d’atteinte cardiaque (bloc auriculo-ventriculaire, syncope, palpitations) ou neurologique aiguë (paralysie faciale, méningite) exigeant une évaluation hospitalière immédiate. | `inspq-lyme` |
| 20 | `refer-md-same-day` | Référence médicale le jour même — maladie de Lyme active suspectée (JAMAIS de dose unique) | L’érythème migrant (>= 5 cm) ou un tableau fébrile/articulaire post-piqûre requiert une antibiothérapie curative complète (10 à 28 jours); une dose unique de doxycycline est insuffisante et proscrite. | `inesss-pmn-lyme` |
| 30 | `observation-supportive` | Contre-indication à la doxycycline (grossesse ou allergie) — surveillance 30 jours | Aucun autre antibiotique ne doit remplacer la doxycycline en PPE; surveiller l’apparition de rougeur >= 5 cm ou de fièvre durant 30 jours. (L’allaitement demeure compatible avec la dose unique.) | `inesss-pmn-lyme` |
| 40 | `observation-supportive` | Critères de PPE non atteints — aucune prophylaxie, surveillance active 30 jours | Tique non-Ixodes, exposition hors zone endémique, attachement < 24 h ou délai > 72 h après retrait : le risque de transmission est très faible ou la fenêtre d’efficacité est dépassée. | `msss-lyme-ppe` |
| 50 | `initiate-therapy` | Prescrire la doxycycline PPE en dose unique (200 mg adulte; compatible allaitement) | Les 5 critères INESSS/MSSS sont validés (5/5) chez un adulte asymptomatique non enceinte (allaitement compatible après discussion éclairée); remettre les consignes d’administration et de suivi 30 jours. | `inesss-pmn-lyme` |
| 52 | `initiate-therapy` | Prescrire la doxycycline PPE pédiatrique (4,4 mg/kg si < 45 kg; 200 mg si >= 45 kg) | Les 5 critères INESSS/MSSS sont validés (5/5) chez un patient < 18 ans avec poids documenté (4,4 mg/kg si < 45 kg; 200 mg si >= 45 kg); remettre les consignes et le suivi 30 jours. | `inesss-pmn-lyme` |
| 95 | `test-then-treat` | Compléter l’évaluation des 5 critères INESSS/MSSS, l’âge/poids et exclure toute lésion active | Données insuffisantes pour décider de la PPE : confirmer l’espèce Ixodes, le secteur, les durées (>= 24 h attachée, <= 72 h post-retrait), l’absence d’érythème migrant, l’âge (et poids si < 18 ans) et la grossesse/allergie. | `inesss-pmn-lyme` |

#### Therapeutic Regimens (3)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Doxycycline` | PO | 200 mg PO en dose unique (1 seule prise) | Dose unique | Prendre avec aliments (ou compote) et un grand verre d’eau en demeurant assis/debout >= 30 min (œsophagite); espacer de 2 h fer/calcium/magnésium/antiacides; protection solaire. Compatible avec l’allaitement en dose unique (INESSS). | `inesss-pmn-lyme` |
| `first-line` | pediatric | `Doxycycline` | PO | 4,4 mg/kg PO en dose unique (ou 200 mg si poids >= 45 kg) | Dose unique | Selon l’INESSS et les guides pédiatriques, une dose unique de doxycycline est sécuritaire chez l’enfant quel que soit l’âge (sans risque de coloration dentaire permanente). Administrer avec aliment mou non laitier (ex. compote) et eau. | `inesss-pmn-lyme` |
| `special-population` | pregnancy | `Clinical surveillance (no alternative antibiotic PEP)` | PO | Aucune antibioprophylaxie en dose unique si grossesse ou allergie aux tétracyclines (amoxicilline/céfuroxime non validées en PPE); l’allaitement est compatible avec la doxycycline PPE | Surveillance active durant 30 jours | Observer quotidiennement le site de piqûre et l’état général : consulter sans délai pour traitement curatif (ex. amoxicilline en grossesse) si érythème migrant >= 5 cm ou fièvre. | `inesss-pmn-lyme` |

#### Follow-Up Plan (1)

- **Pendant 30 jours suivant la piqûre:** Absence d’érythème migrant (>= 5 cm), de syndrome pseudo-grippal inexpliqué, de douleur/gonflement articulaire ou de symptôme cardiaque/neurologique. *Si non amélioré:* Consulter un médecin le jour même si un érythème migrant ou une fièvre apparaît; composer le 911 en cas de syncope, palpitations, paralysie faciale ou raideur de nuque. *(réf: `msss-lyme-ppe`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-pmn-lyme` | `INESSS` | `2025-08-26` | [Protocole médical national — Prophylaxie post-exposition (PPE) de la maladie de Lyme](https://www.inesss.qc.ca/thematiques/medicaments/protocoles-medicaux-nationaux-et-ordonnances-associees/maladie-de-lyme-ppe.html) |
| `msss-lyme-ppe` | `MSSS / Québec.ca` | `2025-05-01` | [Maladie de Lyme — Information aux professionnels et prophylaxie post-exposition](https://www.quebec.ca/sante/problemes-de-sante/a-z/maladie-de-lyme/professionnels/a-propos) |
| `inspq-lyme` | `INSPQ` | `2025-05-01` | [Maladie de Lyme — Surveillance, cartographie des zones à risque et prévention](https://www.inspq.qc.ca/zoonoses/maladie-de-lyme) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl31-maladie-lyme-prophylaxie

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl31-maladie-lyme-prophylaxie --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl31-nausees-vomissements"></a>
### 5. `pl31-nausees-vomissements` — Nausées et vomissements (hors grossesse) (PL 31 / PL 67)

*EN Title:* Nausea and Vomiting (Non-Pregnancy) (Bill 31 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl31-nausees-vomissements` |
| **Framework / Category** | `PL31` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | gastroenterologie, soins-primaires, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from CPS Oral Ondansetron in Acute Gastroenteritis position statement (2018), CPS Caring for Kids / Soins de nos enfants ORS dehydration guidance (2018), APES 2024 QT-interval risk assessment tool, Health Canada DPD safety monographs (domperidone, metoclopramide, ondansetron), and OPQ Bill 31 / Bill 67 practice framework. |

- **Summary (FR):** Algorithme de triage clinique des nausées et vomissements aigus hors grossesse : repérage des urgences 911 (hématémèse, déshydratation sévère, abdomen aigu/FID, traumatisme crânien, acidocétose/douleur thoracique), réhydratation par SRO à petites gorgées, critères de Beers du dimenhydrinate, limite <= 5 jours du métoclopramide, dépistage QT (APES) et sérotoninergique de l’ondansétron, et restrictions cardiovasculaires de la dompéridone.
- **Summary (EN):** Clinical triage pathway for acute non-pregnancy nausea and vomiting: screens 911 emergencies (hematemesis, severe dehydration, rigid/RLQ abdomen, head trauma, DKA/chest pain), structures small-sip ORS rehydration, and enforces Beers caution for dimenhydrinate, <= 5-day metoclopramide caps, APES QT/serotonin checks for ondansetron, and domperidone CV limits.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 ou diriger vers l’urgence en cas d’hématémèse (sang rouge) ou vomissements marc de café, de déshydratation sévère (oligurie/anurie, confusion, léthargie, syncope), d’abdomen rigide ou douleur en fosse iliaque droite (FID), de traumatisme crânien, de douleur thoracique ou de signes d’acidocétose diabétique.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour un triage infirmier hors des heures d’ouverture en l’absence de drapeau rouge vital, tout en amorçant de petites gorgées de SRO si tolérées.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** En vertu des activités prévues au PL 31 / PL 41 et de la modernisation sous le PL 67, le pharmacien évalue la gravité des nausées et vomissements aigus, amorce la réhydratation orale (SRO) et encadre l’usage sécuritaire des antiémétiques MVL ou prescrits selon les critères cliniques et les ordonnances actives.
- **Prérequis (`age-2-years-and-acute-benign-course`):** Patient âgé de 2 ans ou plus présentant des nausées ou vomissements aigus (<= 48 h) sans signe chirurgical, neurologique ou métabolique grave. *(réf: `opq-pl67`)*
- **Prérequis (`qt-electrolyte-and-beers-screened`):** Dépistage systématique du risque d’allongement du QT (outil APES), des pertes électrolytiques, du risque sérotoninergique, des inhibiteurs du CYP3A4 et des critères gériatriques de Beers. *(réf: `apes-qt-tool`)*
- **Exclusion légale (`infant-under-2-years`):** Nourrisson ou enfant de moins de 2 ans (déshydratation rapide et diagnostics pédiatriques graves à exclure par un médecin). *(réf: `opq-pl67`)*
- **Exclusion légale (`intractable-or-prolonged-48-72h`):** Vomissements incoercibles > 48 à 72 h, intolérance complète aux liquides > 24 h, vomissements bilieux/fécaloïdes ou perte de poids. *(réf: `cps-soins-deshydratation`)*
- **Exclusion légale (`pregnancy-or-drug-toxicity`):** Grossesse confirmée/suspectée (utiliser le protocole NVP gravidique), chimio/radiothérapie active sans protocole dédié ou intoxication médicamenteuse suspectée. *(réf: `health-canada-dpd`)*

#### Red Flags (11)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `hematemesis-or-severe-dehydration` | `urgent-911` | Hématémèse/vomissements marc de café, oligurie/anurie, altération de conscience ou choc — urgence 911 immédiate. | `cps-soins-deshydratation` |
| `acute-abdomen-head-trauma-dka-chest` | `urgent-911` | Abdomen rigide, douleur FID, traumatisme crânien, raideur cervicale, douleur thoracique ou acidocétose (DKA) — urgence 911. | `opq-pl67` |
| `infant-under-2-years` | `refer-md-same-day` | Nourrisson/enfant < 2 ans — évaluation médicale urgente requise (risque rapide de déshydratation). | `opq-pl67` |
| `intractable-or-prolonged-48-72h` | `refer-md-same-day` | Vomissements incoercibles > 48–72 h, intolérance liquidienne > 24 h ou vomissements bilieux/fécaloïdes — référence médicale le jour même. | `cps-soins-deshydratation` |
| `toxicity-or-high-risk-comorbidity` | `refer-md-same-day` | Intoxication médicamenteuse suspectée, diabète instable ou immunodépression — évaluation médicale le jour même. | `health-canada-dpd` |
| `pregnancy-nvp-pathway` | `refer-md-72h` | Grossesse confirmée ou suspectée — basculer vers le protocole dédié aux nausées et vomissements de la grossesse (PUQE-24). | `opq-pl67` |
| `apes-qt-prolongation-caution` | `pharmacist-caution` | Risque QT élevé (outil APES) ou hypokaliémie/hypomagnésémie — ÉVITER l’ondansétron et la dompéridone; prioriser la SRO et corriger les électrolytes. | `apes-qt-tool` |
| `serotonin-toxicity-caution` | `pharmacist-caution` | Médicament sérotoninergique actif — dépister le syndrome sérotoninergique et éviter ou espacer étroitement l’ondansétron. | `health-canada-dpd` |
| `domperidone-age-cv-cyp3a4-caution` | `pharmacist-caution` | Âge > 60 ans, trouble cardiaque ou inhibiteur CYP3A4 — dompéridone CONTRE-INDIQUÉE selon Santé Canada (max absolu 30 mg/j si admissible). | `health-canada-dpd` |
| `elderly-beers-anticholinergic-caution` | `pharmacist-caution` | Âge >= 65 ans (Beers) ou risque anticholinergique — ÉVITER le dimenhydrinate (délirium, sédation, chutes, rétention urinaire). | `health-canada-dpd` |
| `metoclopramide-eps-td-caution` | `pharmacist-caution` | Contre-indication au métoclopramide (< 18 ans, Parkinson, épilepsie, SEP/occlusion) — ne pas prescrire; chez l’adulte admissible, limiter strictement à <= 5 jours. | `health-canada-dpd` |

#### Decision Tree Outcomes (8)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence immédiate / 911 | Hémorragie digestive haute, déshydratation sévère/altération de conscience, abdomen chirurgical, trauma crânien, douleur thoracique ou acidocétose. | `cps-soins-deshydratation` |
| 20 | `refer-md-same-day` | Référence médicale le jour même | Enfant < 2 ans, vomissements incoercibles > 48–72 h, intolérance liquidienne > 24 h, vomissements bilieux ou suspicion de toxicité/comorbidité instable. | `opq-pl67` |
| 30 | `refer-md-72h` | Basculer vers le protocole NVP de grossesse (PUQE-24) | Grossesse confirmée ou suspectée : appliquer la stratification PUQE-24 et les choix de première ligne périnataux. | `opq-pl67` |
| 40 | `observation-supportive` | Protocole SRO pédiatrique à petites gorgées (2 à 17 ans) et surveillance rapprochée | Chez l’enfant de >= 2 ans sans drapeau rouge, la SRO en petites gorgées fréquentes est prioritaire; éviter le métoclopramide (< 18 ans) et la dompéridone, et évaluer prudemment un avis médical si vomissements persistants. | `opq-pl67` |
| 45 | `observation-supportive` | SRO seule sans antiémétique (contre-indications QT, métoclopramide et Beers/anticholinergique) | Lorsque le risque QT (excluant ondansétron/dompéridone), les contre-indications du métoclopramide ET le risque anticholinergique/Beers (excluant dimenhydrinate) coexistent, éviter tout antiémétique et prioriser la SRO à petites gorgées avec avis MD si échec. | `apes-qt-tool` |
| 50 | `initiate-therapy` | Réhydratation SRO + antiémétique adulte sélectionné selon QT (APES), sérotonine, CYP3A4 et Beers | Adulte sans drapeau rouge ni risque QT/Beers majeur : combiner SRO à petites gorgées avec dimenhydrinate (si < 65 ans) ou métoclopramide (<= 5 j) / ondansétron (si QT et sérotonine vérifiés). | `cps-oral-ondansetron-ge` |
| 60 | `initiate-therapy` | Réhydratation SRO et option épargnant l’intervalle QT (éviter ondansétron et dompéridone) | Risque QT positif selon l’outil APES : proscrire ondansétron et dompéridone; privilégier la SRO et envisager métoclopramide <= 5 j (si non contre-indiqué) ou dimenhydrinate si < 65 ans sans risque anticholinergique. | `apes-qt-tool` |
| 90 | `observation-supportive` | Protocole SRO à petites gorgées, diète douce et réévaluation sous 24–48 h | Symptômes légers ou étiologie encore incertaine sans signe de gravité; privilégier l’hydratation orale fractionnée et consulter un médecin si persistance > 48 h. | `opq-pl67` |

#### Therapeutic Regimens (5)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Oral rehydration salts (WHO/balanced Na-glucose ORS)` | PO | 5 à 15 mL toutes les 5 à 10 minutes à la cuillère ou par petites gorgées; augmenter graduellement après 1–2 h sans vomissement (cible ~50–100 mL/kg sur 4 h si déshydratation légère-modérée) | Jusqu’à reprise d’une hydratation et alimentation normales | Éviter les grands verres d’un coup, les jus très sucrés, boissons gazeuses et l’eau pure exclusive lors de pertes digestives importantes (risque d’hyponatrémie). | `opq-pl67` |
| `first-line` | all | `Dimenhydrinate` | PO / PR | Adulte (< 65 ans) : 50 mg PO ou PR q4–6h PRN; Enfant (>= 2 ans) : 1,25 mg/kg/dose q6h PRN (seulement si indispensable en pharmacie) | Courte durée (24 à 48 heures) | Critères de Beers : ÉVITER chez les >= 65 ans (délirium, sédation, chutes, effets anticholinergiques). Éviter < 2 ans, glaucome à angle fermé et HBP. | `health-canada-dpd` |
| `second-line` | adult | `Metoclopramide` | PO | 5 à 10 mg PO TID avant les repas et au coucher PRN | MAXIMUM STRICT de 5 jours consécutifs | Risque de symptômes extrapyramidaux (dystonie aiguë, akathisie) et de dyskinésie tardive irréversible : limiter à <= 5 jours. Contre-indiqué si < 18 ans, Parkinson, épilepsie ou occlusion GI. | `health-canada-dpd` |
| `second-line` | all | `Ondansetron` | PO / ODT | Adulte : 4 à 8 mg PO/ODT q8h PRN; Enfant (>= 6 mois / >= 8 kg sous avis médical) : 0,15 mg/kg dose unique (2 mg si 8–15 kg, 4 mg si 15–30 kg) | Dose unique ou courte durée (24 à 72 heures) | Dépister l’allongement du QT (outil APES, hypokaliémie/hypomagnésémie fréquentes lors de vomissements) et les interactions sérotoninergiques (ISRS/IRSN/triptans/tramadol). Surveiller constipation et céphalées. | `apes-qt-tool` |
| `second-line` | adult | `Domperidone` | PO | 10 mg PO jusqu’à TID avant les repas | Plus courte durée nécessaire (réévaluation <= 5–7 j) | RESTRICTIONS SANTÉ CANADA : ÉVITER chez > 60 ans, insuffisance cardiaque, QT prolongé, troubles électrolytiques, insuffisance hépatique modérée-sévère ou inhibiteurs CYP3A4 / médicaments QT. | `health-canada-dpd` |

#### Follow-Up Plan (2)

- **12 à 24 heures:** Capacité à retenir de petites gorgées de SRO, reprise d’une diurèse claire régulière (>= 1 miction q6–8h) et diminution des vomissements. *Si non amélioré:* Diriger vers l’urgence ou 911 si incapacité totale de boire, oligurie/anurie, somnolence, étourdissements ou apparition de sang/douleur abdominale. *(réf: `opq-pl67`)*
- **48 à 72 heures:** Résolution des vomissements et retour progressif à une alimentation solide tolérée; vérifier l’arrêt du métoclopramide <= 5 jours. *Si non amélioré:* Référence médicale obligatoire si persistance > 48–72 h afin d’exclure une cause organique, métabolique, infectieuse ou iatrogène. *(réf: `cps-soins-deshydratation`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cps-oral-ondansetron-ge` | `Société canadienne de pédiatrie` | `2018-12-19` | [L’utilisation d’ondansétron par voie orale au département d’urgence pour traiter les vomissements aigus liés à la gastroentérite](https://www.cps.ca/fr/documents/position/ondansetron-par-voie-orale) |
| `cps-soins-deshydratation` | `Société canadienne de pédiatrie (Soins de nos enfants)` | `2018-07-01` | [La déshydratation et la diarrhée chez l’enfant — Réhydratation orale (SRO)](https://soinsdenosenfants.cps.ca/handouts/health-conditions-and-treatments/dehydration_and_diarrhea) |
| `apes-qt-tool` | `APES` | `2024-12-05` | [Outil d’évaluation du risque d’allongement de l’intervalle QT](https://www.apesquebec.org/system/files/2024-12/20241205_RPECA_outil_QT.pdf) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Avis et monographies d’antiémétiques (dompéridone, métoclopramide, ondansétron)](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl31-nausees-vomissements

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl31-nausees-vomissements --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl31-salbutamol-urgence"></a>
### 6. `pl31-salbutamol-urgence` — Salbutamol en situation d’urgence et crise respiratoire (PL 31 / PL 67)

*EN Title:* Emergency Salbutamol & Acute Bronchospasm Triage (Bill 31 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl31-salbutamol-urgence` |
| **Framework / Category** | `PL31` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | pneumologie, urgence, allergologie, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from Canadian Thoracic Society (CTS) asthma and COPD exacerbation guidelines, Health Canada DPD salbutamol and epinephrine monographs, and OPQ Bill 31 / Bill 67 emergency pathways (2026-10-14). |

- **Summary (FR):** Protocole de triage d’urgence pour l’administration et la délivrance de salbutamol : repérage immédiat 911 (silence auscultatoire, cyanose, incapacité à prononcer des phrases complètes, SpO2 < 90–92 %, épuisement/confusion, anaphylaxie nécessitant épinéphrine IM), protocole d’administration de secours (4 à 10 inhalations via chambre d’espacement aux 20 min), approvisionnement d’urgence en cas d’inhalateur épuisé et révision obligatoire du contrôleur anti-inflammatoire.
- **Summary (EN):** Emergency triage protocol for salbutamol administration and supply: immediate 911 recognition (silent chest, cyanosis, inability to speak full sentences, SpO2 < 90–92%, exhaustion/confusion, anaphylaxis requiring IM epinephrine), rescue dosing (4–10 puffs via spacer every 20 min while awaiting EMS), emergency resupply when prescribed SABA is exhausted in stable patients, and mandatory post-crisis ICS controller review.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer immédiatement le 911 en présence de silence auscultatoire, cyanose, incapacité à parler en phrases complètes, SpO2 < 90–92 %, tirage intense ou épuisement/confusion. En attendant les secours, administrer 4 à 10 inh. de salbutamol 100 mcg via chambre d’espacement aux 20 min (ou épinéphrine IM en priorité si anaphylaxie).
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture pour un patient stable sans drapeau rouge vital nécessitant un avis infirmier en attendant le suivi médical.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Dans le cadre des activités d’urgence (PL 31 et décret 1340-2026 sous le PL 67), le pharmacien peut prescrire et administrer du salbutamol (agoniste bêta-adrénergique de courte durée) en situation d’urgence respiratoire aiguë ou assurer un dépannage sécuritaire lorsque l’inhalateur prescrit est épuisé, tout en activant le 911 si indiqué.
- **Prérequis (`acute-bronchospasm-or-empty-saba`):** Situation d’urgence caractérisée soit par un bronchospasme aigu à soulager immédiatement (avec appel 911 si critique), soit par l’épuisement/perte d’un inhalateur de BACA prescrit chez un patient connu. *(réf: `opq-pl67`)*
- **Prérequis (`post-crisis-controller-review`):** Engagement à vérifier l’adhésion à un corticostéroïde inhalé (CSI / CSI-formotérol) afin de prévenir la monothérapie chronique par BACA et planifier un suivi médical rapide. *(réf: `cts-guidelines`)*
- **Exclusion légale (`anaphylaxis-requires-epinephrine-first`):** Anaphylaxie (urticaire/angio-œdème, stridor, hypotension) : le salbutamol seul est insuffisant — administrer immédiatement l’épinéphrine IM et appeler le 911. *(réf: `health-canada-dpd`)*
- **Exclusion légale (`undiagnosed-dyspnea-cardiac-pe`):** Dyspnée aiguë inaugurale sans diagnostic d’asthme/MPOC (ex. embolie pulmonaire, œdème pulmonaire, pneumothorax, corps étranger) — orientation médicale urgente obligatoire. *(réf: `cts-guidelines`)*

#### Red Flags (6)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `anaphylaxis-epinephrine-911` | `urgent-911` | Anaphylaxie suspectée — appeler le 911 et administrer immédiatement l’épinéphrine IM (le salbutamol seul ne traite ni le choc ni l’œdème laryngé). | `health-canada-dpd` |
| `severe-acute-bronchospasm-911` | `urgent-911` | Détresse respiratoire critique (silence, cyanose, phrases impossibles, SpO2 < 90–92 %, épuisement/confusion) — appeler le 911 et administrer 4–10 inh. salbutamol via espaceur aux 20 min en attendant les secours. | `cts-guidelines` |
| `refractory-bronchospasm-911` | `urgent-911` | Bronchospasme réfractaire au BACA (échec à 20 min ou rechute < 2–4 h) — appeler le 911 / urgence hospitalière. | `cts-guidelines` |
| `undiagnosed-dyspnea-referral` | `refer-md-same-day` | Dyspnée/sifflement sans diagnostic préalable d’asthme ou de MPOC — référence médicale le jour même (écarter pneumonie, embolie, insuffisance cardiaque). | `cts-guidelines` |
| `avoid-chronic-saba-monotherapy` | `pharmacist-caution` | ALERTE CONTRÔLEUR : proscrire la monothérapie chronique par BACA (>= 2 flacons/an = risque d’exacerbation fatale). Revoir l’ajout d’un CSI ou budésonide-formotérol. | `cts-guidelines` |
| `spacer-mandatory-for-rescue` | `pharmacist-caution` | Aucune chambre d’espacement disponible : fournir et enseigner l’usage d’un espaceur (1 inhalation à la fois, 4–6 respirations lentes) pour maximiser le dépôt pulmonaire. | `cts-guidelines` |

#### Decision Tree Outcomes (5)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence vitale 911 + Salbutamol 4–10 inh. aux 20 min (ou Épinéphrine IM si anaphylaxie) | Détresse respiratoire sévère, bronchospasme réfractaire ou anaphylaxie : intervention immédiate sur place en attendant le transport ambulancier. | `cts-guidelines` |
| 20 | `refer-md-same-day` | Référence médicale le jour même — Dyspnée non diagnostiquée | Toute dyspnée inaugurale sans antécédent respiratoire connu exige un bilan diagnostique médical rapide. | `cts-guidelines` |
| 30 | `initiate-therapy` | Administrer/prescrire salbutamol de secours via espaceur + réévaluation à 20 min | Bronchospasme léger à modéré sans signe 911 : administrer 4–10 inh. via espaceur, vérifier la réponse à 20 min, appeler le 911 si échec et revoir le contrôleur CSI. | `cts-guidelines` |
| 40 | `adjust-therapy` | Dépannage d’urgence en salbutamol + révision anti-inflammatoire (CSI) | Patient stable à court d’inhalateur : assurer l’accès d’urgence au BACA tout en vérifiant l’observance au CSI, la technique d’espaceur et la liaison médicale. | `opq-pl67` |
| 95 | `test-then-treat` | Compléter le triage d’urgence (anaphylaxie, détresse 911, statut diagnostique) | Évaluation incomplète : exclure anaphylaxie, signes 911 et bronchospasme réfractaire et confirmer le contexte d’urgence avant de délivrer ou d’administrer le salbutamol. | `cts-guidelines` |

#### Therapeutic Regimens (4)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Salbutamol` | Inhalation (pMDI + spacer) | Salbutamol 100 mcg/inh. via chambre d’espacement (1 bouffée / 4–6 respirations lentes) : 5 inh. si < 20 kg (4–8 inh. selon sévérité) et 10 inh. si >= 20 kg (4–10 inh.), répétées aux 20 min jusqu’à 3 cycles (1 h) | Secours aigu (surveillance continue sur 20–60 min) | La chambre d’espacement est essentielle (efficacité équivalente au nébuliseur avec moins d’effets systémiques et sans aérosolisation). Surveiller fréquence cardiaque, tremblements, tirage et SpO2; appeler le 911 si soulagement < 2–4 h. | `cts-guidelines` |
| `first-line` | all | `Epinephrine` | IM (anterolateral mid-thigh) | Épinéphrine 1 mg/mL IM face antérolatérale de la cuisse : < 15 kg : 0,01 mg/kg IM via ampoule 1 mg/mL (ou 0,15 mg selon poids/dispositif d’urgence); 15 à < 30 kg : 0,15 mg IM; >= 30 kg : 0,3 mg IM (ou 0,3–0,5 mg via ampoule adulte); répétable aux 5–15 min | Urgence anaphylactique immédiate | Traitement vital de 1re intention en anaphylaxie : ne jamais retarder pour tenter d’abord le salbutamol. Administration par le pharmacien soumise aux attestations OPQ (Décret 1340-2026 art. 10–11). | `health-canada-dpd` |
| `second-line` | all | `Salbutamol` | Inhalation (pMDI + spacer) | Salbutamol 100 mcg/inh. : 1 à 2 inhalations aux 4–6 heures PRN (dépannage d’urgence lorsque l’inhalateur prescrit est épuisé ou perdu chez un patient stable) | Dépannage ponctuel jusqu’à la réévaluation médicale / renouvellement CSI | Ne jamais banaliser une surutilisation (>= 2 flacons/an ou > 2 j/sem.) : prévenir la monothérapie chronique par BACA et coordonner l’ajout/ajustement d’un CSI. | `cts-guidelines` |
| `supportive` | all | `Budesonide-Formoterol / Inhaled Corticosteroid (ICS)` | Inhalation | Vérifier ou amorcer (via protocole asthme chronique / prescripteur) un traitement anti-inflammatoire par CSI quotidien ou budésonide-formotérol PRN/MART selon les lignes directrices SCT | Traitement de fond continu post-crise | Le salbutamol traite uniquement le bronchospasme et laisse persister l’inflammation bronchique; une crise aiguë justifie souvent une réévaluation pour CSI ou courte cure orale médicale. | `cts-guidelines` |

#### Follow-Up Plan (2)

- **20 à 60 minutes (crise aiguë):** Amélioration franche de la dyspnée, capacité à parler en phrases complètes, réduction du tirage et SpO2 >= 92 % maintenue. *Si non amélioré:* Appeler immédiatement le 911 et poursuivre salbutamol 4–10 inh. aux 20 min via espaceur (ou épinéphrine IM si anaphylaxie) jusqu’à l’arrivée des paramédics. *(réf: `cts-guidelines`)*
- **24 à 72 heures post-crise ou dépannage:** Stabilité respiratoire soutenue sans recours répété au BACA, révision médicale complétée si crise récente et plan de traitement de fond par CSI confirmé. *Si non amélioré:* Orientation médicale urgente pour évaluation d’une cure de corticostéroïde oral et ajustement du traitement de fond selon le protocole asthme chronique. *(réf: `cts-guidelines`)*

#### Primary Citations (3)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `cts-guidelines` | `Société canadienne de thoracologie (CTS)` | `2021-08-01` | [Canadian Thoracic Society 2021 Guideline Update: Diagnosis and Management of Asthma in Preschoolers, Children and Adults — CTS Guideline Library](https://cts-sct.ca/guideline-library/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Salbutamol 100 mcg AD et Épinéphrine IM](https://health-products.canada.ca/dpd-bdpp) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl31-salbutamol-urgence

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl31-salbutamol-urgence --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl31-strep-test-prelevement"></a>
### 7. `pl31-strep-test-prelevement` — Prélèvement de gorge et test rapide SGA — Triage pré-test (PL 31 / PL 67)

*EN Title:* Throat Swabbing & Rapid GAS Testing — Pre-Test Triage (Bill 31 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl31-strep-test-prelevement` |
| **Framework / Category** | `PL31` / `testing-triage` |
| **Clinical Domains** | infectiologie, orl, depistage, pediatrie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS Pharyngite-amygdalite optimal use guide, CPS 2021 Group A Streptococcal pharyngitis statement, CDC Group A Strep clinical guidance, and OPQ Bill 67 practice framework (2026-10-14). |

- **Summary (FR):** Protocole de triage diagnostique pour déterminer l’admissibilité au prélèvement pharyngé et au test antigénique rapide (RADT) du streptocoque du groupe A (SGA) via le score de Centor modifié : exclusion des urgences des voies aériennes (911), contre-indications ORL, enfants < 3 ans et haut risque RAA (culture requise), technique stérile amygdales/paroi postérieure, culture obligatoire si RADT négatif chez < 15 ans et exclusions de frais du Décret 1341-2026 art. 60.1(b).
- **Summary (EN):** Diagnostic triage protocol gating pharyngeal swabbing and Group A Streptococcus (GAS) rapid antigen detection testing (RADT) via Modified Centor scoring: screens 911 airway/peritonsillar flags, recent ENT surgery/bleeding contraindications, < 3 yr and high-ARF-risk culture-only exclusions, sterile bilateral tonsillar/posterior pharyngeal swab technique, mandatory < 15 yr negative-RADT throat culture, and Decree 1341-2026 s. 60.1(b) test-cost exclusions.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** NE JAMAIS prélever la gorge et composer immédiatement le 911 en présence de stridor, détresse respiratoire, hypersalivation, incapacité d’avaler les liquides, trismus, voix étouffée (« patate chaude »), déviation uvulaire ou raideur cervicale.
- **Info-Santé (811):** Orienter vers Info-Santé 811 hors des heures d’ouverture pour un triage infirmier si la pharmacie est fermée et qu’aucun signe de menace des voies aériennes n’est présent.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 31 et le cadre consolidé du PL 67 (Décret 1340-2026 art. 12), le pharmacien peut introduire un écouvillon dans le pharynx afin d’effectuer un prélèvement de gorge pour test rapide SGA chez le patient admissible, puis appliquer la prise en charge appropriée selon le résultat.
- **Prérequis (`age-3-or-older-no-arf-risk`):** Patient âgé de 3 ans ou plus, sans antécédent de rhumatisme articulaire aigu (RAA), d’immunosuppression ni d’origine en communauté à haute incidence de RAA. *(réf: `cps-gas-2021`)*
- **Prérequis (`centor-3-plus-or-close-contact`):** Score de Centor modifié >= 3 (ou symptôme pharyngé aigu avec contact étroit confirmé SGA <= 14 j), sans syndrome viral franc ni contre-indication au prélèvement. *(réf: `inesss-pharyngite`)*
- **Exclusion légale (`airway-epiglottitis-or-abscess-911`):** Menace des voies aériennes, épiglottite ou abcès péri-amygdalien suspectés : prélèvement pharyngé formellement proscrit (risque de laryngospasme/obstruction) -> 911. *(réf: `inesss-pharyngite`)*
- **Exclusion légale (`ent-surgery-bleeding-or-under-3`):** Chirurgie ORL/amygdalienne récente, saignement muqueux actif/coagulopathie sévère ou âge < 3 ans : exclure le prélèvement en pharmacie et orienter vers le médecin. *(réf: `opq-pl67`)*
- **Exclusion légale (`high-arf-risk-culture-only`):** Risque élevé de RAA, immunosuppression ou récidives >= 3/an : ne pas se fier au RADT seul; culture bactérienne de gorge et suivi médical requis. *(réf: `cps-gas-2021`)*

#### Red Flags (5)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `airway-epiglottitis-no-swab-911` | `urgent-911` | Menace des voies aériennes, épiglottite ou abcès péri-amygdalien — NE PAS PRÉLEVER la gorge et appeler immédiatement le 911. | `inesss-pharyngite` |
| `swab-ent-bleeding-contraindication` | `refer-md-same-day` | Contre-indication ORL ou hémorragique au prélèvement pharyngé — ne pas écouvillonner et référer le jour même. | `opq-pl67` |
| `age-under-3-exclude-radt` | `refer-md-same-day` | Âge < 3 ans — SGA rare et prélèvement rapide de routine non indiqué en pharmacie; évaluation médicale requise. | `cps-gas-2021` |
| `high-arf-risk-culture-required` | `refer-md-same-day` | Terrain à haut risque de RAA ou immunosuppression — test rapide insuffisant; culture bactérienne formelle et suivi médical requis. | `cps-gas-2021` |
| `prolonged-symptoms-over-9d` | `refer-md-same-day` | Symptômes > 9 jours (>= 9,1 j) — diagnostic alternatif à exclure par un médecin. | `inesss-pharyngite` |

#### Clinical Calculators (1)

- **`modified-centor-mcisaac` — Score de Centor modifié (McIsaac) — Indication du prélèvement SGA** (6 items, 2 risk bands) *(réf: `inesss-pharyngite`)*

#### Decision Tree Outcomes (8)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 — Prélèvement pharyngé proscrit | La stimulation pharyngée peut précipiter un laryngospasme complet en présence d’épiglottite ou d’abcès profond. | `inesss-pharyngite` |
| 20 | `refer-md-same-day` | Référence médicale — Exclusion au RADT ou culture formelle requise | Âge < 3 ans, contre-indication ORL/saignement, symptômes > 9 j ou haut risque de RAA nécessitant une évaluation médicale et/ou culture. | `cps-gas-2021` |
| 30 | `initiate-therapy` | RADT positif — Amorcer l’antibiothérapie ciblée (protocole Pharyngite SGA) | Confirmation microbiologique du SGA obtenue; évaluer l’allergie aux pénicillines et le poids pédiatrique pour prescrire selon le protocole PL 67. | `inesss-pharyngite` |
| 35 | `refer-md-72h` | RADT négatif chez < 15 ans — Culture de gorge de confirmation obligatoire | La sensibilité imparfaite du RADT chez l’enfant/adolescent (< 15 ans) impose une culture bactérienne avant d’écarter le SGA; suspendre l’antibiotique en attendant. | `cdc-gas` |
| 36 | `observation-supportive` | RADT négatif dès 15 ans — Culture non requise, soins de soutien viraux | Chez >= 15 ans sans facteur de risque RAA, un RADT négatif suffit à écarter la pharyngite à SGA; éviter les antibiotiques et privilégier l’analgésie. | `cdc-gas` |
| 40 | `test-then-treat` | Effectuer le prélèvement pharyngé stérile et le test rapide SGA | Score de Centor modifié >= 3 (ou contact étroit SGA <= 14 j) sans exclusion ni syndrome viral franc; prélever amygdales et pharynx postérieur en évitant langue/joues. | `inesss-pharyngite` |
| 50 | `observation-supportive` | Score Centor < 3 sans contact SGA — Test non indiqué, soins de soutien viraux | Score de Centor modifié <= 2 sans contact étroit SGA et sans drapeau rouge : éviter le surdiagnostic de portage et privilégier l’analgésie et l’hydratation. | `cdc-gas` |
| 95 | `test-then-treat` | Compléter le triage pré-test (âge, durée, drapeaux rouges, score Centor modifié) | Données insuffisantes pour décider du prélèvement ou d’un suivi viral : compléter les questions d’exclusion ORL/voies aériennes, l’âge, la durée et les critères de Centor. | `inesss-pharyngite` |

#### Therapeutic Regimens (3)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | all | `Rapid GAS Antigen Detection Test (RADT) Swabbing Procedure` | Oropharyngeal swab | Écouvillon stérile en polyester/rayonne/flocage (jamais alginate de calcium ni coton sur bois). Abaisser la langue sous bon éclairage et frotter fermement les deux loges amygdaliennes ET la paroi pharyngée postérieure avec rotation | Lecture exacte selon le délai du fabricant (ex. 5–10 min) | ÉVITER tout contact avec la langue, la luette, le palais mou, les joues (muqueuse buccale) ou les lèvres afin de prévenir les faux négatifs. Porter gants, masque et protection oculaire. | `cdc-gas` |
| `second-line` | pediatric | `Confirmatory Bacterial Throat Culture (< 15 years)` | Laboratory microbiology referral | Si RADT négatif chez un patient de 3 à 14 ans : coordonner un prélèvement pour culture bactérienne sur gélose au sang de mouton et différer l’antibiothérapie jusqu’au résultat | Résultat de culture habituel en 24–48 heures | La suspension d’un antibiotique en attente d’une culture (jusqu’à 9 jours post-début) reste sécuritaire pour la prévention du RAA selon l’INESSS et la SCP. | `cps-gas-2021` |
| `supportive` | all | `Acetaminophen / Ibuprofen` | PO | Acétaminophène ou ibuprofène à dose usuelle selon âge/poids pour douleur pharyngée et fièvre en cas de score faible ou d’attente de culture | Selon les symptômes | Vérifier le poids pédiatrique exact et l’absence de contre-indication rénale/gastrique aux AINS; éviter l’AAS chez l’enfant/adolescent. | `inesss-pharyngite` |

#### Follow-Up Plan (2)

- **24 à 48 heures (si culture < 15 ans):** Réception du résultat de culture bactérienne de confirmation chez l’enfant/adolescent < 15 ans à RADT négatif. *Si non amélioré:* Si culture positive : amorcer rapidement l’antibiothérapie ciblée selon le protocole Pharyngite SGA; si aggravation avant résultat, référer sans délai. *(réf: `cps-gas-2021`)*
- **48 à 72 heures (tableau viral / non testé):** Régression progressive de l’odynophagie et de la fièvre sans apparition de nouveaux exsudats, trismus ou éruption. *Si non amélioré:* Réévaluer le score clinique ou orienter vers un médecin si persistance, aggravation ou apparition de signes d’alarme. *(réf: `inesss-pharyngite`)*

#### Primary Citations (4)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-pharyngite` | `INESSS` | `2016-03-01` | [Guide d’usage optimal — Pharyngite-amygdalite chez l’enfant et l’adulte](https://www.inesss.qc.ca/formations-et-outils-cliniques/outils-cliniques/outils-par-thematiques/outils/pharyngite-amygdalite-infections-respiratoires.html) |
| `cps-gas-2021` | `Société canadienne de pédiatrie` | `2021-07-29` | [La pharyngite à streptocoque du groupe A : guide pratique pour le diagnostic et le traitement](https://cps.ca/fr/documents/position/la-pharyngite-a-streptocoque) |
| `cdc-gas` | `CDC` | `2024-04-01` | [Clinical Guidance for Group A Streptococcal Pharyngitis](https://www.cdc.gov/group-a-strep/hcp/clinical-guidance/strep-throat.html) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl31-strep-test-prelevement

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl31-strep-test-prelevement --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl31-vih-post-exposition"></a>
### 8. `pl31-vih-post-exposition` — Prophylaxie postexposition au VIH — PPE (PL 31 / PL 67)

*EN Title:* HIV Post-Exposure Prophylaxis — PEP (Bill 31 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl31-vih-post-exposition` |
| **Framework / Category** | `PL31` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | infectiologie, prevention, sante-sexuelle |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from MSSS Guide pour la prophylaxie et le suivi après une exposition au VIH, au VHB et au VHC (2025), CMAJ 2025 Canadian HIV PrEP/PEP guideline update, INSPQ Espace ITSS VIH tools, Health Canada DPD monographs, and OPQ Bill 67 practice guide (2026-10-14). |

- **Summary (FR):** Démarche d’urgence pour évaluer et amorcer la prophylaxie postexposition au VIH (PPE <= 72 h, idéalement < 2–4 h, avec trousse de départ après test VIH rapide négatif), exclure primo-infection, VIH+ ou délai > 72 h, prescrire les bilans (VIH/VHB/VHC/ITSS/ClCr/grossesse), gérer 28 j de BIC/FTC/TAF, DTG + TDF/FTC ou raltégravir avec espacement des cations, alerte rebond VHB (Ag HBs+), suivi à 4 et 12 sem. et passerelle PrEP.
- **Summary (EN):** Urgent pathway to evaluate and start HIV post-exposure prophylaxis (PEP <= 72 h, ideally < 2–4 h, starter pack after negative rapid HIV), exclude acute HIV, known HIV+, or > 72 h delay, order baseline HIV/HBV/HCV/STI/CrCl/pregnancy labs, guide 28-day BIC/FTC/TAF, DTG + TDF/FTC, or raltegravir with cation spacing and HBsAg+ flare warning, schedule 4-wk and 12-wk HIV tests, and bridge to PrEP.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger immédiatement vers l’urgence en cas d’agression sexuelle aiguë (soins médicaux/médico-légaux), syndrome méningé ou toxicité systémique grave. Pour toute exposition à risque VIH <= 72 h si la pharmacie ne peut délivrer immédiatement une trousse de départ PPE, orienter sans délai vers l’urgence hospitalière afin de débuter la 1re dose en < 2–4 heures.
- **Info-Santé (811):** Contacter Info-Santé 811 hors des heures d’ouverture pour localiser immédiatement un centre désigné offrant la trousse de départ PPE (< 72 h) et le suivi VHB/ITSS.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 31 (et le cadre consolidé du PL 67), le pharmacien peut évaluer d’urgence une exposition à risque de VIH survenue depuis <= 72 heures, prescrire les analyses de laboratoire initiales, amorcer sans délai une trithérapie PPE (trousse de départ ou 28 jours selon le bilan) et assurer l’orientation médicale collaborative rapide.
- **Prérequis (`exposure-within-72h-window`):** Exposition significative au VIH (sexuelle ou parentérale) datant de 72 heures ou moins (administration idéale en < 2–4 heures; aucune attente injustifiée). *(réf: `msss-ppe-2025`)*
- **Prérequis (`hiv-negative-or-rapid-test-baseline`):** Statut VIH présumé négatif (test VIH rapide ou prélèvement sanguin 4e génération réalisé le jour même) et absence de symptômes de primo-infection aiguë. *(réf: `cmaj-prep-pep-2025`)*
- **Prérequis (`baseline-lab-and-hbv-panel-ordered`):** Prescription et prélèvement des bilans de base : VIH 4e gén., VHB (Ag HBs, Ac anti-HBs, Ac anti-HBc), VHC, ITSS (syphilis, chlamydia, gonorrhée), ClCr/DFGe, ALT, FSC et test de grossesse si pertinent. *(réf: `msss-ppe-2025`)*
- **Exclusion légale (`exposure-past-72h`):** Exposition remontant à > 72 heures : la PPE n’est plus recommandée; orienter pour suivi sérologique (base, 4–6 sem. et 12 sem.), dépistage ITSS et évaluation PrEP si risque continu. *(réf: `msss-ppe-2025`)*
- **Exclusion légale (`known-hiv-or-acute-seroconversion`):** Séropositivité au VIH connue (ou personne source avec charge virale indétectable < 200 copies/mL soutenue : risque sexuel nul, I=I) ou symptômes de primo-infection aiguë (fièvre, éruption, ulcères buccaux, pharyngite, adénopathies) -> référer d’urgence pour ARN VIH. *(réf: `cmaj-prep-pep-2025`)*
- **Exclusion légale (`pediatric-pregnancy-severe-ckd-hbsag`):** Enfant (< 25 kg pour BIC/FTC/TAF vs < 35 kg pour TDF/FTC), grossesse (dolutégravir + TDF/FTC sous avis médical), ClCr < 30 mL/min ou Ag HBs+ : amorcer la 1re dose sans retard si <= 72 h et coordonner d’urgence avec un spécialiste VIH/hépatologie. *(réf: `msss-ppe-2025`)*

#### Red Flags (8)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `assault-or-systemic-emergency` | `urgent-911` | Agression sexuelle aiguë ou urgence systémique/méningée — composer le 911 / diriger vers l’urgence hospitalière sans délai. | `msss-ppe-2025` |
| `known-hiv-or-acute-seroconversion` | `refer-md-same-day` | VIH positif ou primo-infection aiguë suspectée — PPE contre-indiquée (risque de résistance); référer d’urgence pour ARN VIH et trithérapie complète. | `cmaj-prep-pep-2025` |
| `exposure-over-72h` | `refer-md-72h` | Délai > 72 heures — la PPE est inefficace; référer pour dépistage sériel VIH (base, 4–6 sem., 12 sem.), ITSS et évaluation PrEP. | `msss-ppe-2025` |
| `pregnancy-or-pediatric-special-pep` | `refer-md-same-day` | Grossesse (préférer dolutégravir + TDF/FTC) ou enfant < 35 kg — ne pas retarder la 1re dose si <= 72 h, mais coordonner le jour même avec spécialiste VIH/pédiatrie. | `msss-ppe-2025` |
| `renal-impairment-under-60` | `refer-md-72h` | ClCr < 60 mL/min — éviter TDF/FTC (préférer BIC/FTC/TAF si ClCr >= 30 mL/min, ou ajuster sans ténofovir si ClCr < 30 mL/min avec avis spécialiste VIH le jour même). | `cmaj-prep-pep-2025` |
| `polyvalent-cation-and-ugt-inducer-alert` | `pharmacist-caution` | Cations multivalents (Ca/Mg/Al/Fe/Zn) : sous BIC/FTC/TAF, >= 2 h avant Al/Mg/Ca/Fe à jeun (ou Ca/Fe avec aliment; >= 6 h après Al/Mg par prudence); sous DTG, >= 2 h avant ou >= 6 h après. Éviter rifampine/carbamazépine/millepertuis. | `health-canada-dpd` |
| `hbv-flare-or-piq-vaccine-need` | `pharmacist-caution` | Alerte VHB : si Ag HBs+, l’arrêt du TDF ou TAF/FTC au jour 28 peut déclencher une hépatite fulminante de rebond (suivi hépatique requis); si non immunisé et risque VHB, administrer vaccin VHB +/- IgHB selon PIQ. | `msss-ppe-2025` |
| `prep-bridge-candidate-day-28` | `pharmacist-caution` | Risque d’exposition VIH continu : planifier dès le jour 28 une passerelle directe vers la PrEP (après test VIH de 4e génération négatif à 4 sem., sous PL 67). | `cmaj-prep-pep-2025` |

#### Decision Tree Outcomes (10)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Urgence 911 / Hôpital (agression sexuelle aiguë ou syndrome méningé) | Nécessite des soins d’urgence, médico-légaux, amorce immédiate de la PPE (< 2–4 h) et prophylaxie VHB/ITSS. | `msss-ppe-2025` |
| 20 | `refer-md-same-day` | Référence le jour même (VIH+, primo-infection, grossesse ou < 35 kg) | Toute primo-infection ou VIH+ contre-indique la PPE; la grossesse et la pédiatrie < 35 kg requièrent une coordination immédiate sans retarder la 1re dose si <= 72 h. | `cmaj-prep-pep-2025` |
| 25 | `observation-supportive` | Risque sexuel nul (I=I : charge virale source < 200 copies/mL >= 6 mois) — PPE non requise | Selon l’INSPQ/MSSS et CMAJ 2025, une charge virale soutenue < 200 copies/mL annule la transmission sexuelle; offrir plutôt le dépistage ITSS de routine. | `cmaj-prep-pep-2025` |
| 30 | `refer-md-72h` | Délai > 72 heures — PPE non indiquée; dépistage sériel à 4–6 et 12 sem. + évaluation PrEP | Au-delà de 72 h, la PPE perd son efficacité protectrice; planifier le suivi sérologique VIH/VHB/VHC/ITSS et évaluer l’amorce d’une PrEP après exclusion d’infection. | `msss-ppe-2025` |
| 35 | `refer-md-same-day` | ClCr < 30 mL/min (<= 72 h) : coordination VIH urgente le jour même pour PPE sans ténofovir (sans retarder la dose 1) | À ClCr < 30 mL/min, TDF/FTC et BIC/FTC/TAF standards sont à éviter : ne JAMAIS retarder la 1re dose si <= 72 h, mais joindre d’urgence le spécialiste VIH pour un schéma ajusté sans ténofovir (ex. DTG/RAL + 3TC/ZDV ou ajustement rénal). | `cmaj-prep-pep-2025` |
| 40 | `initiate-therapy` | Amorcer immédiatement une trousse de départ PPE (<= 72 h, ClCr >= 60) + bilans sanguins d’urgence | Exposition <= 72 h (ClCr >= 60 mL/min) avec test VIH rapide négatif ou bilan en attente : ne JAMAIS retarder la 1re dose (< 2–4 h); remettre 3–5 jours (BIC/FTC/TAF ou DTG + TDF/FTC) et compléter les 28 jours dès réception des bilans. | `msss-ppe-2025` |
| 42 | `initiate-therapy` | ClCr 30–59,9 mL/min (<= 72 h) : privilégier BIC/FTC/TAF (éviter TDF/FTC) + suivi rénal/bilans | Avec ClCr entre 30 et 59,9 mL/min, éviter TDF/FTC en raison de la néphrotoxicité et privilégier BIC/FTC/TAF (autorisé dès ClCr >= 30 mL/min), sans retarder la 1re dose (< 2–4 h), avec contrôle créatinine et passerelle PrEP au jour 28 si risque continu. | `cmaj-prep-pep-2025` |
| 45 | `initiate-therapy` | Trousse de départ PPE immédiate (ClCr inconnue/en attente, <= 72 h) — privilégier BIC/FTC/TAF | Si la ClCr de base est en attente lors d’une exposition <= 72 h, ne JAMAIS retarder la dose 1 : délivrer une trousse de départ (privilégier BIC/FTC/TAF en cas de doute rénal), prélever ClCr/VIH/VHB le jour même et vérifier la ClCr sous 48–72 h. | `msss-ppe-2025` |
| 50 | `initiate-therapy` | Prescrire et compléter les 28 jours de PPE (ClCr >= 60, BIC/FTC/TAF ou DTG + TDF/FTC) + suivis 4 et 12 sem. | Exposition <= 72 h avec VIH de base négatif confirmé et ClCr >= 60 mL/min : délivrer 28 jours complets, vérifier l’espacement des cations, le statut Ag HBs et la passerelle PrEP au jour 28 si risque continu. | `cmaj-prep-pep-2025` |
| 90 | `test-then-treat` | Confirmer immédiatement l’heure d’exposition (<= 72 h) et le statut VIH de base | Toute évaluation PPE est une urgence temps-dépendante : vérifier sans délai l’heure exacte d’exposition (<= 72 h), le test VIH rapide et les bilans VHB/ClCr pour ne pas rater la fenêtre d’efficacité. | `msss-ppe-2025` |

#### Therapeutic Regimens (3)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Bictegravir / Emtricitabine / Tenofovir alafenamide (BIC/FTC/TAF)` | PO | 50 mg / 200 mg / 25 mg : 1 comprimé PO DIE (comprimé unique) | 28 jours complets (ou trousse de départ 3–5 j puis complément ad 28 j) | 1er choix MSSS/CMAJ 2025 (>= 25 kg vs >= 35 kg pour TDF/FTC; ClCr >= 30 mL/min). Contre-indiqué avec rifampine, millepertuis, carbamazépine, phénytoïne, dofétilide. Cations (Al/Mg/Ca/Fe) : >= 2 h avant à jeun ou >= 6 h après Al/Mg par prudence (Ca/Fe permis avec aliment selon monographie canadienne). Alerte rebond VHB si Ag HBs+. | `msss-ppe-2025` |
| `first-line` | adult | `Dolutegravir + Tenofovir DF / Emtricitabine` | PO | Dolutégravir 50 mg PO DIE + TDF/FTC 300/200 mg 1 comprimé PO DIE | 28 jours complets | ClCr >= 60 mL/min requis pour TDF/FTC; option privilégiée en grossesse selon avis médical. Espacer dolutégravir >= 2 h avant ou >= 6 h après cations Ca/Fe/Al/Mg/Zn (antiacides Al/Mg jamais avec aliment). Metformine max 1000 mg/j. DTG 50 mg BID si inducteur UGT/CYP inévitable. Alerte rebond VHB si Ag HBs+. | `cmaj-prep-pep-2025` |
| `second-line` | adult | `Raltegravir + Tenofovir DF / Emtricitabine` | PO | Raltégravir 400 mg PO BID (schéma PPE standard; ou 1200 mg HD = 2 x 600 mg DIE — ne JAMAIS substituer 3 x 400 mg) + TDF/FTC 300/200 mg PO DIE | 28 jours complets | Peu d’interactions CYP450, mais proscrire les antiacides Al/Mg et espacer/éviter les suppléments de Ca/Fe/Zn (surtout avec 1200 mg DIE). ClCr >= 60 mL/min pour TDF/FTC; alerte rebond VHB si Ag HBs+. | `msss-ppe-2025` |

#### Follow-Up Plan (3)

- **48 à 72 heures (et à 1–2 semaines):** Vérification des résultats de base (VIH 4e gén. négatif, statut Ag HBs, ClCr/ALT, ITSS), tolérance gastro-intestinale/céphalées et délivrance du solde jusqu’à 28 jours si trousse de départ fournie. *Si non amélioré:* Cesser la PPE et référer d’urgence si VIH de base positif; coordonner suivi hépatologique si Ag HBs+ avant la fin des 28 jours; ajuster en cas de toxicité rénale ou intolérance sévère. *(réf: `msss-ppe-2025`)*
- **4 à 6 semaines post-exposition (et fin des 28 jours):** Test VIH de 4e génération négatif à 4–6 semaines (plus bilan rénal/hépatique si indiqué) et évaluation d’une passerelle immédiate vers la PrEP (sans interruption) si exposition continue. *Si non amélioré:* Si test VIH réactif/indéterminé ou suspicion de primo-infection, orienter d’urgence pour ARN VIH et trithérapie; si Ag HBs+, surveiller les transaminases après l’arrêt. *(réf: `cmaj-prep-pep-2025`)*
- **12 semaines post-exposition (3 mois):** Sérologie VIH de 4e génération négative confirmant définitivement l’absence de séroconversion (ainsi que VHC/syphilis selon le risque d’exposition). *Si non amélioré:* En cas de séroconversion ou nouvelle exposition, arrimer immédiatement avec l’équipe spécialisée VIH/ITSS ou réévaluer l’admissibilité PrEP. *(réf: `msss-ppe-2025`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `msss-ppe-2025` | `MSSS` | `2025-02-10` | [Guide pour la prophylaxie et le suivi après une exposition au VIH, au VHB et au VHC](https://publications.msss.gouv.qc.ca/msss/fichiers/2024/24-338-01W.pdf) |
| `cmaj-prep-pep-2025` | `CMAJ / CTN+` | `2025-12-01` | [Canadian guideline on HIV pre- and postexposure prophylaxis: 2025 update (CMAJ 2025;197:E1374–E1391)](https://doi.org/10.1503/cmaj.250511) |
| `inspq-espace-itss-vih` | `INSPQ` | `2025-01-01` | [Espace ITSS — Outils cliniques VIH (PPE / PrEP)](https://www.inspq.qc.ca/espace-itss/outils-vih) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (PL 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Bictégravir/FTC/TAF, Dolutégravir, Raltégravir et TDF/FTC](https://health-products.canada.ca/dpd-bdpp) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl31-vih-post-exposition

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl31-vih-post-exposition --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---

<a id="protocol-pl31-zona"></a>
### 9. `pl31-zona` — Zona — herpès zoster aigu (PL 31 / PL 67)

*EN Title:* Acute Herpes Zoster — Shingles (Bill 31 / Bill 67)

| Attribute | Value |
|---|---|
| **Protocol ID** | `pl31-zona` |
| **Framework / Category** | `PL31` / `minor-ailment-pl41-pl31` |
| **Clinical Domains** | dermatologie, infectiologie, neurologie, ophtalmologie |
| **Effective Date** | `2026-12-07` |
| **Current Status** | `community-proposed` (`unverified` — `automatically curated; not human verified`) |
| **Clean-Room Basis** | Authored clean-room from INESSS Herpes Zoster Ophthalmicus GUO (2018), MSSS Daycare/School Infection Guide (document-000374), INSPQ PIQ Shingrix immunization guidance, Health Canada DPD monographs, and OPQ PL 31 / PL 67 standards. |

- **Summary (FR):** Démarche clinique de triage du zona aigu pour détecter d’emblée le zona ophtalmique (signe de Hutchinson, atteinte oculaire), le syndrome de Ramsay Hunt, la méningo-encéphalite et les formes disséminées ou immunodéprimées, amorcer l’antiviral oral dans la fenêtre <= 72 h avec ajustement CrCl/DFGe, soulager la douleur aiguë, prévenir la contagion et planifier le vaccin Zona-SU (Shingrix).
- **Summary (EN):** Clinical pathway for acute shingles triage to urgently identify herpes zoster ophthalmicus (Hutchinson sign, eye symptoms), Ramsay Hunt syndrome, meningoencephalitis, and disseminated or immunocompromised cases, initiate oral antivirals within <= 72 h with eGFR/CrCl adjustment, manage acute pain, prevent VZV transmission, and counsel on post-episode RZV (Shingrix) vaccination.

#### Emergency Routing (`911` & `811`)

- **Urgence (911):** Composer le 911 ou diriger d’urgence en ophtalmologie/hôpital en présence de rougeur/douleur oculaire, trouble visuel, vésicules sur le bout du nez (signe de Hutchinson), otalgie avec paralysie faciale (Ramsay Hunt), céphalée avec raideur de nuque/confusion ou > 20 lésions hors du dermatome principal.
- **Info-Santé (811):** Orienter vers Info-Santé 811 pour triage infirmier hors des heures d’ouverture en l’absence d’atteinte crânienne, neurologique ou disséminée.

#### Regulatory Eligibility & Prerequisites (`PL 67` / `OPQ`)

- **Cadre légal:** Sous la loi 31 (et le cadre consolidé de la loi 67), le pharmacien peut amorcer un antiviral oral pour un zona dermatomal typique non crânien chez l’adulte immunocompétent dans les 72 heures suivant l’éruption, avec orientation médicale obligatoire dans les 72 heures suivant l’amorce.
- **Prérequis (`unilateral-noncranial-dermatome`):** Éruption vésiculaire douloureuse unilatérale typique limitée à un dermatome du tronc ou des membres (épargnant la tête, le visage, les yeux et les oreilles) chez l’adulte immunocompétent (>= 18 ans). *(réf: `opq-pl67`)*
- **Prérequis (`within-72h-rash-onset`):** Début des lésions cutanées depuis 72 heures ou moins (fenêtre thérapeutique optimale pour limiter la réplication virale et la douleur). *(réf: `inesss-zona`)*
- **Prérequis (`medical-followup-within-72h`):** Engagement à consulter un médecin ou une IPS dans les 72 heures suivant l’amorce (ou fractionnement possible de l’ordonnance si suivi incertain selon les règles de l’OPQ). *(réf: `opq-pl67`)*
- **Exclusion légale (`head-ophthalmic-or-ramsay-hunt`):** Zona touchant la tête, le front, l’œil, le bout du nez (signe de Hutchinson) ou l’oreille/nerf facial (Ramsay Hunt) : ne pas prescrire de façon autonome, diriger d’urgence. *(réf: `inesss-zona`)*
- **Exclusion légale (`cns-or-disseminated-zoster`):** Signes de méningo-encéphalite (céphalée, raideur cervicale, confusion) ou zona disséminé (> 20 lésions hors du dermatome primaire / atteinte bilatérale) -> urgence 911. *(réf: `inesss-zona`)*
- **Exclusion légale (`immunocompromised-pregnancy-pediatric`):** Patient immunodéprimé, enceinte ou âgé de moins de 18 ans : référence médicale rapide le jour même (risque de dissémination ou besoin d’acyclovir IV). *(réf: `opq-pl67`)*
- **Exclusion légale (`onset-past-72h-crusted`):** Éruption évoluant depuis > 72 heures déjà croûtée sans nouvelle vésicule (bénéfice antiviral incertain hors avis médical ciblé). *(réf: `inesss-zona`)*

#### Red Flags (10)

| Code | Severity | Clinical Criterion (FR) | Citation |
|---|---|---|---|
| `herpes-zoster-ophthalmicus` | `urgent-911` | Zona ophtalmique suspecté (œil rouge/douloureux, vision modifiée, vésicule sur le bout du nez / signe de Hutchinson) — urgence ophtalmique / 911. | `inesss-zona` |
| `ramsay-hunt-syndrome` | `urgent-911` | Syndrome de Ramsay Hunt suspecté (otalgie, vésicules auriculaires, paralysie faciale, vertiges) — urgence médicale / ORL immédiate. | `inesss-zona` |
| `zoster-meningoencephalitis` | `urgent-911` | Signes de méningo-encéphalite (céphalée sévère, raideur cervicale, confusion) — urgence 911 immédiate. | `inesss-zona` |
| `disseminated-herpes-zoster` | `urgent-911` | Zona disséminé (> 20 vésicules hors dermatome primaire) — urgence hospitalière pour traitement intraveineux et isolement. | `inesss-zona` |
| `immunocompromised-zoster` | `refer-md-same-day` | Patient immunodéprimé — référence médicale le jour même obligatoire (risque de dissémination viscérale). | `opq-pl67` |
| `pregnancy-zoster` | `refer-md-same-day` | Grossesse ou allaitement — évaluation médicale le jour même pour confirmer le traitement antiviral sécuritaire. | `opq-pl67` |
| `pediatric-zoster` | `refer-md-same-day` | Âge < 18 ans — évaluation médicale le jour même requise (exclusion pédiatrique pour amorce autonome). | `opq-pl67` |
| `severe-ckd-or-hemodialysis-zoster` | `refer-md-same-day` | DFGe/CrCl < 10 mL/min ou hémodialyse — coordination médicale/néphrologique le jour même requise avant la posologie antivirale (risque d’encéphalopathie). | `health-canada-dpd` |
| `antiviral-hypersensitivity-zoster` | `refer-md-same-day` | Allergie aux antiviraux nucléosidiques — ne pas amorcer valacyclovir/famciclovir/acyclovir; évaluation médicale le jour même requise. | `health-canada-dpd` |
| `contagion-vulnerable-contacts` | `pharmacist-caution` | Contact avec femme enceinte non immunisée, nouveau-né ou personne immunodéprimée — couvrir les lésions et éviter le contact jusqu’aux croûtes. | `msss-guide-infections` |

#### Decision Tree Outcomes (7)

| Priority | Outcome | Rule Label (FR) | Rationale (FR) | Citation |
|---:|---|---|---|---|
| 10 | `urgent-911` | Orientation urgente 911 / ophtalmologie / urgence hospitalière | Zona ophtalmique (signe de Hutchinson/symptômes oculaires), Ramsay Hunt, méningo-encéphalite ou zona disséminé (> 20 lésions) : ne jamais retarder l’évaluation spécialisée. | `inesss-zona` |
| 20 | `refer-md-same-day` | Référence médicale le jour même (immunosuppression, grossesse, < 18 ans, DFGe < 10/HD ou allergie) | Critères d’exclusion ou DFGe < 10 / hémodialyse / allergie antivirale empêchant l’amorce autonome et exigeant une coordination médicale/néphrologique le jour même. | `opq-pl67` |
| 30 | `adjust-therapy` | Amorcer l’antiviral <= 72 h avec ajustement rénal (CrCl/DFGe 10–59 mL/min) + suivi MD <= 72 h | Zona dermatomal non crânien <= 72 h avec fonction rénale diminuée (10–59 mL/min) : choisir l’intervalle ajusté selon CrCl/DFGe pour valacyclovir, famciclovir ou acyclovir, soulager la douleur et référer au médecin sous 72 h. | `health-canada-dpd` |
| 40 | `initiate-therapy` | Amorcer valacyclovir, famciclovir ou acyclovir oral (<= 72 h) + suivi MD <= 72 h | Adulte immunocompétent avec DFGe/CrCl >= 60 mL/min et zona dermatomal non crânien <= 72 h : amorcer l’antiviral oral de 1re intention pour 7 jours, gérer la douleur aiguë et orienter vers le médecin sous 72 heures. | `opq-pl67` |
| 45 | `test-then-treat` | Vérifier DFGe/CrCl avant d’amorcer l’antiviral oral (<= 72 h) | Fonction rénale inconnue : vérifier rapidement les résultats de laboratoire (DSQ/DPE) ou prescrire/coordonner une créatininémie avec le médecin avant une cure de 7 jours (risque d’encéphalopathie si IRC méconnue). | `health-canada-dpd` |
| 50 | `refer-md-72h` | Début > 72 h avec nouvelles vésicules actives — avis médical rapide et analgésie | La présence de nouvelles vésicules actives au-delà de 72 h justifie un avis médical rapide pour évaluer l’intérêt d’un antiviral tardif et ajuster le traitement de la douleur. | `inesss-zona` |
| 90 | `observation-supportive` | Lésions croûtées > 72 h — analgésie, soins cutanés, isolement et conseil Zona-SU | Au-delà de 72 h sans nouvelle vésicule, prioriser le contrôle de la douleur aiguë/neuropathique, la prévention de la transmission VZV et la vaccination RZV post-épisode selon le PIQ. | `inspq-piq-shingrix` |

#### Therapeutic Regimens (7)

| Line | Population | Medication INN | Route | Regimen (FR) | Duration (FR) | Cautions (FR) | Citation |
|---|---|---|---|---|---|---|---|
| `first-line` | adult | `Valacyclovir` | PO | 1000 mg PO TID (aux 8 heures) amorcé <= 72 h après le début de l’éruption | 7 jours | Vérifier DFGe/CrCl (ajuster si < 50 mL/min); encourager une hydratation abondante; biodisponibilité supérieure à l’acyclovir. | `inesss-zona` |
| `special-population` | renal-adjusted | `Valacyclovir` | PO | CrCl >= 50 : 1000 mg q8h; CrCl 30–49 : 1000 mg q12h; CrCl 10–29 : 1000 mg q24h; CrCl < 10 / hémodialyse : 500 mg q24h (après dialyse) | 7 jours | Ajustement impératif pour prévenir l’encéphalopathie et l’insuffisance rénale aiguë. | `health-canada-dpd` |
| `first-line` | adult | `Famciclovir` | PO | 500 mg PO TID (aux 8 heures) amorcé <= 72 h après le début de l’éruption | 7 jours | Ajuster si CrCl < 60 mL/min; éviter en grossesse/allaitement faute de données suffisantes. | `inesss-zona` |
| `special-population` | renal-adjusted | `Famciclovir` | PO | CrCl >= 60 : 500 mg q8h; CrCl 40–59 : 500 mg q12h; CrCl 20–39 : 500 mg q24h; CrCl < 20 / hémodialyse : 250 mg q24h (après dialyse) | 7 jours | — | `health-canada-dpd` |
| `second-line` | renal-adjusted | `Acyclovir` | PO | CrCl > 25 : 800 mg PO 5 fois/jour (q4h éveillé); CrCl 10–25 : 800 mg q8h; CrCl < 10 / hémodialyse : 800 mg q12h (après dialyse) | 7 jours | Schéma à 5 prises quotidiennes moins pratique; préféré en grossesse sur avis médical si antiviral systémique indiqué. | `health-canada-dpd` |
| `supportive` | all | `Acetaminophen / Ibuprofen` | PO | Acétaminophène régulier (500–1000 mg q6h, max 4 g/j) +/- AINS court terme si sans contre-indication; référence médicale rapide pour adjuvant neuropathique (gabapentinoïde/ATC) si douleur modérée-sévère | Selon l’évolution de la douleur | Éviter les AINS chez l’aîné (>= 65–75 ans), en insuffisance rénale (DFGe < 60), antécédent d’ulcère/hémorragie GI, insuffisance cardiaque/HTA instable ou prise d’anticoagulants/antiplaquettaires; ajuster les gabapentinoïdes selon la fonction rénale. | `inesss-zona` |
| `special-population` | all | `Recombinant Zoster Vaccine (RZV / Shingrix)` | IM | 2 doses IM (0 et 2 à 6 mois); selon le PIQ, attendre au moins 12 mois après un épisode de zona (et >= 6 mois après la fin du traitement actif pour un zona ophtalmique) | Série de 2 doses | Vaccin recombinant non vivant (PIQ : >= 12 mois post-épisode et >= 6 mois post-traitement actif d’un zona ophtalmique). Avertir de consulter rapidement en cas de récidive oculaire (rougeur/douleur/vision floue) après vaccination; vérifier l’admissibilité gratuite. | `inspq-piq-shingrix` |

#### Follow-Up Plan (2)

- **Dans les 72 heures suivant l’amorce:** Consultation médicale/IPS obligatoire pour confirmation diagnostique; absence d’apparition de vésicules faciales, signe de Hutchinson, douleur oculaire ou otalgie. *Si non amélioré:* Diriger immédiatement aux urgences ou en ophtalmologie si signes oculaires, paralysie faciale, confusion ou extension disséminée. *(réf: `opq-pl67`)*
- **7 à 14 jours (puis 4 semaines si douleur persistante):** Formation des croûtes, absence de surinfection bactérienne et régression progressive de la douleur. *Si non amélioré:* Référer vers un médecin pour prise en charge de la névralgie post-herpétique ou surinfection cutanée; rappeler l’intervalle PIQ pour Shingrix. *(réf: `inesss-zona`)*

#### Primary Citations (5)

| Citation ID | Authority | Published | Source Document Title & URL |
|---|---|---|---|
| `inesss-zona` | `INESSS` | `2018-06-01` | [Guide d’usage optimal : Zona ophtalmique](https://www.inesss.qc.ca/fileadmin/doc/INESSS/Outils/GUO/Zona/Guide_ZonaOphtalmique_web_FR_VF.pdf) |
| `msss-guide-infections` | `MSSS Québec` | `2019-12-01` | [Prévention et contrôle des infections dans les services de garde et écoles du Québec — Guide d’intervention (document-000374)](https://publications.msss.gouv.qc.ca/msss/document-000374/) |
| `inspq-piq-shingrix` | `INSPQ` | `2026-01-01` | [Protocole d’immunisation du Québec (PIQ) — Vaccin contre le zona (Zona-SU / Shingrix)](https://www.inspq.qc.ca/publications/protocole-d-immunisation-du-quebec-piq) |
| `opq-pl67` | `OPQ` | `2026-10-14` | [Guide d’exercice — Les activités professionnelles des pharmaciens (Projet de loi 67)](https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/) |
| `health-canada-dpd` | `Santé Canada` | `2026-01-01` | [Base de données sur les produits pharmaceutiques (DPD) — Monographies valacyclovir, famciclovir et acyclovir](https://health-products.canada.ca/dpd-bdpp) |

#### Pharmacist Sign-Off Checklist

- [ ] **Regulatory & Legal Exclusions (`PL 67` / `OPQ`):** Verified age thresholds, prerequisites, and mandatory physician communication criteria.
- [ ] **Red Flags & Emergency Routing (`911` / `811`):** Verified severity triage and mandatory referral triggers.
- [ ] **Dosing, Duration & Allergy Alternatives (`INESSS` / Monographs):** Verified pediatric/adult/renal regimens and penicillin/sulfa alternatives.
- [ ] **Primary Citations & Publication Dates:** Verified all URLs and dates above against official primary authorities.
- [ ] **Sign-off recorded (`verificationStatus: "pharmacist-verified"`):**

```bash
# Preview first (dry-run, writes nothing):
node scripts/signoff-protocol.mjs --id pl31-zona

# Apply sign-off after manual clinical review & publish updated KA to pharmasoins SWM:
node scripts/signoff-protocol.mjs --id pl31-zona --reviewer "Prénom Nom, pharmacien(ne) OPQ #XXXXX" --apply --confirm-human-pharmacist-review --push-ssh <dkg-ssh-host>
```

---
