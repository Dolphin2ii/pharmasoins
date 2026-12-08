# Arbres décisionnels — Projet de loi 67 (Loi sur la pharmacie) & Entente MSSS–pharmaciens 2025–2030

> [!IMPORTANT]
> **Provenance et limite réglementaire :** Ce document synthétise de façon structurée les arbres décisionnels, exclusions et cas pratiques fondés sur la **Loi sur la pharmacie (Projet de loi 67 / Décret 1340-2026)**, la **Liste des médicaments (article 6.2.4.1)**, l’**Entente MSSS–pharmaciens 2025–2030** et le **Manuel des pharmaciens de la RAMQ**. Il s’agit d’un **outil d’aide à la décision** pour l’assistant Pharmasoins : il ne constitue ni un texte juridique officiel, ni une validation clinique automatisée, ni une adjudication de la RAMQ. Le pharmacien vérifie chaque acte au dossier complet selon les textes légaux et réglementaires en vigueur. Voir aussi [claimability.md](claimability.md) et [pl67-primary-verification.md](pl67-primary-verification.md).

## Architecture de connaissances à deux couches (Pharmasoins AI)

1. **Couche clinique (graphe DKG `0x6c6ad1453153ea0dc5e0c86524e1756aa279C1Ad/pharmasoins`) :**
   - Lecture seule sur la mémoire de travail partagée (`shared-working-memory`) via [`clinical/shared/dkg-rag.mjs`](../clinical/shared/dkg-rag.mjs) et [`pharmasoins-graph.mjs`](../pharmasoins-graph.mjs).
   - Fournit les protocoles cliniques structurés (`ps:ClinicalProtocol`), arbres cliniques (`ps:DecisionNode`), critères légaux PL 67 (`ps:RegulatoryEligibility`), drapeaux rouges (`ps:RedFlagRule`), options thérapeutiques et entrées du catalogue de références (**INESSS, ABCPQ, APPSQ, OPQ, CCS, SQHA**) pour la prise en charge des affections courantes et chroniques.
2. **Couche législation PL 67 & admissibilité RAMQ ([`clinical/shared/pl67-decision-trees.mjs`](../clinical/shared/pl67-decision-trees.mjs)) :**
   - Évalue de manière déterministe le champ d’exercice du PL 67, les exclusions de l’article 6.2.4.1, les listes d’exceptions nommées, les régimes de couverture, les règles de facturation concomitante et l’admissibilité aux règles de l’Entente MSSS–pharmaciens / RAMQ.

---

## 1. Contexte transversal (Champ de pratique vs Facturation)

### Entrée en vigueur et principe général
- **Entente MSSS–pharmaciens 2025–2030 :** durée de 5 ans, du **1er avril 2025** au **31 mars 2030**.
- **Intégration clinique du PL 67 (Décret 1340-2026) :** entrée en vigueur le **9 décembre 2026**, sauf exceptions (ajustements tarifaires liés à la réallocation du code P au **1er avril 2027**).
- **Règle d’or :** le champ de pratique (PL 67 / OPQ — ce que le pharmacien est autorisé cliniquement à faire) et la rémunération (Entente MSSS–pharmaciens / RAMQ — ce qui est facturable à la RAMQ ou à l’assureur) sont **deux questions distinctes**.

### Qui assume la couverture des activités cliniques?

| Régime de couverture | Règles / activités couvertes |
|---|---|
| **Couverture universelle** *(tous les assurés RAMQ du Québec, même assurés au privé)* | Service en vue de prescrire un médicament (**Règles 30, 31, 38**) ; Prise en charge (**Règles 32 à 34, 44**) ; Administration en situation d’urgence ou à des fins thérapeutiques (**Règle 36**) ; Soins palliatifs (**Règle 39**) ; Demande de consultation (**Règle 41**) ; Vaccination (**Règle 42**) |
| **Régime général d’assurance médicaments (RGAM)** | Prolongation (**Règle 35**) ; Administration pour démontrer l’usage approprié (**Règle 36**) ; Substitution thérapeutique (**Règle 37**) ; **Modification d’une thérapie médicamenteuse (Règle 38)** ; Prise en charge après hospitalisation (**Règle 40**) |
| **Assurance médicaments** | **Opinion pharmaceutique (Règle 10)** ; Transmission d’un profil (**Règle 12**) ; Service sur appel (**Règle 43**) |
| **Programmes de gratuité** | IVG médicamenteuse (pilule abortive + tarif consultation) ; ITSS ; Naloxone (+ enseignement notions de base) ; Tuberculose |

### Service assuré tarifé à 0 $, tests et prélèvements
- **Service assuré tarifé à 0 $ :** Lorsqu’une activité assurée (prescription pour problème courant R30, maladie chronique R38 ou prévention R31 ; substitution ; administration thérapeutique R36 ; analyse de labo pour autre motif que l’usage approprié) **ne remplit pas** les critères de rémunération de l’Entente, **aucuns frais ne peuvent être facturés au patient** (« *Dans les situations autres, aucuns frais, service assuré tarifé à 0 $* »).
- **Évaluation de la condition physique et mentale (hors usage approprié) :** service non assuré ; aucuns frais (accessoire au service rendu en vue de prescrire).
- **Prélèvement au-delà du vestibule nasal :** service non assuré ; **frais justes et raisonnables** permis.
- **Tests en pharmacie (ex. streptocoque/RADT, test urinaire) :**
  - **Hors prise en charge (PEC) :** le pharmacien peut facturer son **PUC** au patient pour l’exécution et le matériel (délégation technique possible aux ATP/TP).
  - **Dans le cadre d’une PEC :** les frais liés aux tests sont des frais accessoires **non facturables**, **à l’exception** des prélèvements sanguins effectués par une infirmière à l’emploi de la pharmacie.
- **Information au patient :** informer les patients que des honoraires peuvent s’appliquer même lorsqu’un assureur ou tiers paie 100 % des frais (l’ATP peut transmettre l’information).

### Article 6.2.4.1 de la Liste des médicaments (22 octobre 2026)
Exclusions applicables aux **Règles 30, 31 et 38 (volet prescription)** :
1. Médicaments biologiques de référence (…)
2. Médicaments prescrits à des fins esthétiques ou cosmétiques
3. Médicaments prescrits pour le traitement de l’alopécie ou de la calvitie
4. Médicaments prescrits pour le traitement de la dysfonction érectile
5. Médicaments prescrits pour favoriser la perte de poids
6. Médicaments prescrits pour la cachexie et pour stimuler l’appétit
7. Oxygène
8. Capteurs et émetteurs d’un système de mesure du glucose en continu prescrits pour le suivi du diabète
9. Symdeko MC (…)
10. Médicament dont l’efficacité n’a pas été établie par études (uniquement panel de gènes suggérant une efficacité théorique)
11. Docusate de calcium ou docusate de sodium

---

## 2. Arbre 1 — Prescrire pour une condition courante (`regle-30`)

### Portée clinique & particularités (Loi sur la pharmacie — PL 67)
- **Aucune liste fermée** de problèmes de santé courants (5 critères PL 67 : fréquent ; signes/symptômes typiques, facilement identifiables et évaluables ; évolution généralement favorable avec traitement limité dans le temps ; faible risque de détérioration à court terme ; faible risque de préjudice).
- **Payable qu’il y ait ou non prescription** d’un médicament (**Couverture universelle**).
- **Règle 10 (opinion pharmaceutique)** non facturable en vertu de cette règle.
- Le critère d’annexe I est un **critère de facturation** fondé sur le jugement professionnel ; il ne restreint pas le champ de pratique.

### Logigramme exact

```mermaid
flowchart TD
    N1["1. Collecte de données suffisante (ATP + pharmacien) :<br/>le pharmacien est-il le bon professionnel ?"]
    N2["2. Condition visée à l'article 6.2.4.1<br/>de la Liste des médicaments ?"]
    N3["3. Un traitement des annexes II, III<br/>ou hors annexe est-il approprié ?"]
    N4A["4a. La condition est-elle nommée<br/>parmi les 17 exceptions de la Règle 30 ?"]
    N4B["4b. L'évaluation du besoin de prescrire<br/>concerne-t-elle un médicament d'annexe I ?"]
    OK["Évaluation admissible à la facturation (Règle 30)"]
    NO["Évaluation non admissible à la facturation<br/>(service assuré tarifé à 0 $)"]

    N1 -- Oui --> N2
    N1 -- Non --> NO
    N2 -- Non --> N3
    N2 -- Oui --> NO
    N3 -- Oui --> N4A
    N3 -- Non --> N4B
    N4A -- Oui --> OK
    N4A -- Non --> NO
    N4B -- Oui --> OK
    N4B -- Non --> NO
```

### 17 exceptions nommées à la Règle 30
L’évaluation demeure facturable **même si un traitement d’annexe II, III ou hors annexe est approprié ou choisi** :
1. Acné
2. Aphtes buccaux
3. Candidose cutanée
4. Candidose orale
5. Conjonctivite allergique
6. Dermatite atopique (eczéma)
7. Dermatite de contact allergique
8. Diarrhée du voyageur
9. Dysménorrhée primaire
10. Dyspepsie et reflux gastro-œsophagien
11. Érythème fessier
12. Hémorroïdes
13. Herpès labial
14. Nausées et vomissements **excluant le mal des transports**
15. Pédiculose
16. Rhinite allergique
17. Vaginite à levure

### Cas pratiques vérifiés

| Cas | Situation clinique | Chemin dans l’arbre | Issue facturation |
|---|---|---|---|
| 1 | Pharyngite (+ test RADT streptocoque) | N1 Oui → N2 Non → N3 Non → N4b Oui | **Admissible Règle 30** + RADT au **PUC** (hors PEC) |
| 2 | Impétigo (mupirocine — annexe II/MVL approprié) | N1 Oui → N2 Non → N3 Oui → N4a Non | **Non admissible** (service assuré à 0 $) |
| 3 | Oxyurose avec allergie au pamoate de pyrantel → mébendazole | N1 Oui → N2 Non → N3 Non (allergie) → N4b Oui (Annexe I) | **Admissible Règle 30** |
| 4 | Vaginite à levure | N1 Oui → N2 Non → N3 Oui → N4a Oui (nommée) | **Admissible Règle 30** |
| 5 | Douleur neuropathique post-zostérienne (3 mois post-zona) | N1 Non (pharmacien n’est pas le bon professionnel) | **Non admissible** |
| 6 | Sinusite bactérienne > 10 jours → amoxicilline | N1 Oui → N2 Non → N3 Non → N4b Oui (Annexe I) | **Admissible Règle 30** |
| 6.1 | Douleur associée à la sinusite → naproxène 500 mg | N1 Oui → N2 Non → N3 Oui → N4a Non (douleur non nommée) | **Non admissible** |
| 7 | Verrue → acide salicylique topique | N1 Oui → N2 Non → N3 Oui → N4a Non (non nommée) | **Non admissible** |
| 8 | Eczéma (dermatite atopique) | N1 Oui → N2 Non → N3 Oui → N4a Oui (nommée) | **Admissible Règle 30** |

---

## 3. Arbre 2 — Prescrire en prévention (`regle-31`)

### Portée clinique & particularités
- **PL 67 :** prescrire un médicament d’annexe I pour prévenir l’apparition de maladies, conditions de santé, signes ou symptômes (**retrait de la liste exhaustive**).
- **Payable qu’il y ait ou non prescription** d’un médicament (**Couverture universelle**).
- **Règle 10** non facturable en vertu de cette règle.
- **Vaccination exclue :** l’évaluation relative à la vaccination n’est **jamais** payable avec la Règle 31 (**voir la Règle 42**).
- **Mal des transports exclu :** l’exclusion concernant le mal des transports demeure applicable.

### Logigramme exact

```mermaid
flowchart TD
    N1["1. Collecte de données suffisante :<br/>le pharmacien est-il le bon professionnel ?"]
    N2["2. Condition visée à l'article 6.2.4.1<br/>de la Liste des médicaments ?"]
    N3["3. Un traitement des annexes II, III<br/>ou hors annexe est-il approprié ?"]
    N4A["4a. La condition est-elle nommée<br/>parmi les 4 exceptions de la Règle 31 ?"]
    N4B["4b. L'évaluation du besoin de prescrire<br/>concerne-t-elle un médicament d'annexe I ?"]
    N5["5. Est-il question de vaccination ?"]
    OK["Évaluation admissible à la facturation (Règle 31)"]
    NO["Évaluation non admissible à la facturation<br/>(service assuré tarifé à 0 $)"]
    NOVAC["Évaluation non admissible à la facturation<br/>(Si question de vaccination : voir Règle 42)"]

    N1 -- Oui --> N2
    N1 -- Non --> NO
    N2 -- Non --> N3
    N2 -- Oui --> NO
    N3 -- Oui --> N4A
    N3 -- Non --> N4B
    N4A -- Oui --> N5
    N4A -- Non --> NOVAC
    N4B -- Oui --> N5
    N4B -- Non --> NO
    N5 -- Non --> OK
    N5 -- Oui --> NOVAC
```

### 4 exceptions nommées à la Règle 31
L’évaluation demeure facturable **même si un traitement d’annexe II, III ou hors annexe est approprié ou choisi** :
1. **Cessation tabagique** *(une amorce par type de traitement par année par patient)*
2. **Diarrhée du voyageur**
3. **Supplémentation vitaminique en périnatalité**
4. **Prévention des nausées et vomissements excluant le mal des transports**

### Cas pratiques & exemples

| Cas | Situation | Chemin clé | Issue facturation |
|---|---|---|---|
| 1 | Cessation tabagique (timbres de nicotine) | N1 Oui → N2 Non → N3 Oui → N4a Oui (exception) → N5 Non | **Admissible Règle 31** |
| 2 | Contraception orale d’urgence (lévonorgestrel) | N3 Non (**lévonorgestrel = Annexe I au Québec**) → N4b Oui → N5 Non | **Admissible Règle 31** |
| 3 | Statine en prévention CV chez patient diabétique avec bilan lipidique normal | N3 Non → N4b Oui (Annexe I) → N5 Non | **Admissible Règle 31** |
| 4 | Prophylaxie préexposition au VIH (PrEP) | N3 Non → N4b Oui (Annexe I) → N5 Non | **Admissible Règle 31** |
| 5 | Mal des transports (croisière) | Exclusion expresse mal des transports | **Non admissible** |

Autres exemples cités : traitement de certaines ITSS chez des contacts asymptomatiques, contraception hormonale, prophylaxie santé-voyage, prophylaxie antivirale influenza/COVID-19 à risque, PPE accidentelle VIH, prophylaxie antibiotique (porteurs de valve, piqûre de tique / maladie de Lyme, coqueluche pour contacts étroits).

---

## 4. Arbre 3 — Du patient à l’entente : Règles 38, 32 et 10 (`chronique-38-32-10`)

> *Note : schéma non exhaustif illustrant la logique parallèle et la facturation concomitante.*

### Logigramme exact à deux voies parallèles (et flèches de retour vers la Voie A)

```mermaid
flowchart TD
    N0["Patient atteint d'une ou de maladies<br/>chroniques diagnostiquées traitées"]
    N1["Surveillance de la thérapie :<br/>intervention requise détectée ou problème rapporté"]

    NA["Voie A — Modification (cessation, suspension, ajustement)<br/>ou ajout d'une thérapie nécessaire ?"]
    R38["Modification / Prescription<br/>Règle 38"]
    R10["Opinion pharmaceutique<br/>Règle 10"]
    REF["Référence au médecin de famille<br/>ou autres professionnels"]

    NB1["Voie B — Maladie chronique parmi<br/>les 11 champs ciblés (Règle 32) ?"]
    NB2["La cible thérapeutique<br/>est-elle atteinte ?"]
    NB3["Le patient accepte-t-il la prise en charge<br/>(PEC) par la pharmacie ?"]
    R32["Prise en charge (PEC)<br/>Règle 32"]

    N0 --> N1
    N1 --> NA
    N1 --> NB1

    NA -- Oui --> R38
    NA -- Oui --> R10
    NA -- Oui --> REF

    NB1 -- Oui --> NB2
    NB1 -- "Non (remonte Voie A)" --> NA
    NB2 -- Non --> NB3
    NB2 -- "Oui (remonte Voie A)" --> NA
    NB3 -- Oui --> R32
    NB3 -- "Non (remonte Voie A)" --> NA
```

### 11 champs thérapeutiques ciblés de la Règle 32
1. Hypertension artérielle
2. Dyslipidémie
3. Hypothyroïdie
4. Diabète traité ou non avec de l’insuline
5. Traitement prophylactique de la migraine
6. Douleur chronique
7. Asthme
8. Maladie pulmonaire obstructive chronique (MPOC)
9. **Trouble d’anxiété généralisé** *(nouveau PL 67)*
10. **Trouble dépressif majeur** *(nouveau PL 67)*
11. **Insuffisance cardiaque et insuffisance coronarienne, si absence de suivi en clinique spécialisée d’insuffisance cardiaque** *(nouveau PL 67 — suivi déjà prévu en clinique spécialisée d’IC ⇒ non admissible à la Règle 32)*

### Règles de facturation concomitante et critères clés
- **Surveillance vs PEC :** l’obligation professionnelle de surveillance est incluse dans l’exécution de l’ordonnance ; la **PEC (Règle 32)** est un encadrement planifié et proactif lorsque la cible n’est pas atteinte et que le patient accepte (max **2 rencontres de suivi / 12 mois / champ thérapeutique**, couverture universelle).
- **Concomitance avec Règle 32 :** les autres actes cliniques effectués durant la PEC sont inclus dans la Règle 32, **à l’exception** de la **Règle 38** (modification / prescription chronique) et de la **Règle 10** (opinion sur l’amorce), qui sont facturables en concomitance.
- **Règle 38 — Volet modification/suspension (RGAM) :** retrait de la liste fermée de motifs, mais **justification clinique documentée obligatoire** (risque de réclamation à l’inspection RAMQ). **Non payables :** ajustement de forme, voie ou quantité ; répartition d’une même dose quotidienne selon une fréquence différente ; reprise après suspension par un pharmacien. Un seul tarif même si plusieurs principes actifs.
- **Règle 38 — Volet prescription autonome maladie chronique (Couverture universelle) :** diagnostiquée par un professionnel habilité + faible risque de détérioration à court terme + hors **article 6.2.4.1**. **Non cumulable avec la Règle 10** pour la même amorce. *(Cas pratique : DT2 hors cible sous metformine + sitagliptine → prescription de sémaglutide = admissible Règle 38.)*
- **Règle 10 — Opinion pharmaceutique sur l’amorce (Assurance médicaments) :** recommandation écrite propre au patient visant l’amorce d’au moins un médicament prescrit assuré **RGAM** pour optimiser une condition diagnostiquée (1 tarif par condition diagnostiquée ; ex. plan d’action EAMPOC = admissible Règle 10).

---

## 5. Arbre 4 — Règle 38 – Volet cessation (`regle-38-cessation`)

### Logigramme exact

```mermaid
flowchart TD
    N1["1. Cessation à l'initiative du pharmacien<br/>(aucun autre professionnel n'a cessé avant lui) ?"]
    N2["2. Ordonnance pour un traitement déjà débuté<br/>et actuellement utilisé par le patient ?"]
    N3B["3b. Tenue de dossier : vise-t-elle une des 2 exceptions ?<br/>- Antibiotique jamais servi après test négatif (<= 7 j)<br/>- Substance désignée jamais servie (<= 90 j)"]
    N3A["3a. La cessation a-t-elle<br/>une justification clinique ?"]
    N4["4. Cessation à la suite d'une prescription (R30/R31),<br/>substitution (R37) ou modification/prescription (R38) ?"]
    OK["Cessation admissible à la facturation (Règle 38)"]
    NO["Cessation non admissible à la facturation"]

    N1 -- Oui --> N2
    N1 -- Non --> NO
    N2 -- Oui --> N3A
    N2 -- Non --> N3B
    N3B -- Oui --> OK
    N3B -- Non --> NO
    N3A -- Oui --> N4
    N3A -- Non --> NO
    N4 -- Non --> OK
    N4 -- Oui --> NO
```

### Cas pratique vérifié
- **Mise en situation :** patient diabétique de type 2 sous metformine + sitagliptine ; le pharmacien prescrit le **sémaglutide** (acte admissible sous **Règle 38 volet prescription**) et rédige une ordonnance de cessation de la **sitagliptine**.
- **Chemin :** N1 Oui → N2 Oui → N3a Oui → **N4 Oui** *(suit un acte facturable sous Règle 38)*.
- **Conclusion :** **Cessation non admissible à la facturation** (seule la prescription du sémaglutide sous Règle 38 est admissible).

---

## 6. Annexe et intégration logicielle

- **Volet oncologie orale (Règle 44) :** patient atteint de cancer sous MAVO inscrit hors anti-œstrogènes/anti-androgènes, plan de suivi transmis par l’équipe d’oncologie, MAVO non servi par l’établissement, max 24 mois, max 5 suivis/12 mois ; cumulable avec R38, R10 et R42.
- **Implémentation dans Pharmasoins :**
  - Arbres, listes d’exceptions et évaluateurs purs : [`clinical/shared/pl67-decision-trees.mjs`](../clinical/shared/pl67-decision-trees.mjs)
  - Moteur d’admissibilité et règles PL 67 / RAMQ : module de règles dans [`clinical/shared/`](../clinical/shared/)
  - Client DKG lecture seule (`0x6c6ad1453153ea0dc5e0c86524e1756aa279C1Ad/pharmasoins`) : [`clinical/shared/dkg-rag.mjs`](../clinical/shared/dkg-rag.mjs) et [`pharmasoins-graph.mjs`](../pharmasoins-graph.mjs)
  - Analyse clinique et rédaction assistée zéro PII : [`clinical/shared/ai-clinical.mjs`](../clinical/shared/ai-clinical.mjs) et [`clinical/shared/ai-workflow-assist.mjs`](../clinical/shared/ai-workflow-assist.mjs)

### Actifs DKG publiés dans `0x6c6ad1453153ea0dc5e0c86524e1756aa279C1Ad/pharmasoins`

Compilés en N-Triples déterministes par [`scripts/compile-protocols-to-dkg.mjs`](../scripts/compile-protocols-to-dkg.mjs) (`--only-decision-trees`, ontologie [`kg/schema/pharmasoins-ontology.jsonld`](../kg/schema/pharmasoins-ontology.jsonld)) et partagés en mémoire de travail partagée (`SWM`) :

| Nom KA (`SWM`) | Classe RDF (`ps:...`) | Contenu |
|---|---|---|
| `decision-tree-regle-30` | `ps:BillingDecisionTree` | Arbre Règle 30 (5 nœuds, 2 issues, étapes compactes, non-cumul, citations) |
| `decision-tree-regle-31` | `ps:BillingDecisionTree` | Arbre Règle 31 (6 nœuds, 3 issues dont renvoi vaccination Règle 42, citations) |
| `decision-tree-chronique-38-32-10` | `ps:BillingDecisionTree` | Arbre parallèle Règles 38, 32 et 10 (6 nœuds, 5 issues, concomitance, citations) |
| `decision-tree-regle-38-cessation` | `ps:BillingDecisionTree` | Arbre Règle 38 – Volet cessation (5 nœuds, 2 issues, exceptions 7 j / 90 j, citations) |
| `decision-tree-pl67-reference-lists` | `ps:BillingReferenceCatalog` | 4 `ps:BillingReferenceList` (43 items : art. 6.2.4.1, exceptions R30/R31, 11 champs R32), 3 `ps:ScopeCriterion`, 4 `ps:CoverageRegime`, 9 `ps:BillingPrinciple` |

- **Exposition lecture seule :** [`pharmasoins-graph.mjs`](../pharmasoins-graph.mjs) (`listDecisionTrees`, `getDecisionTree`, `searchClinicalKnowledge`) et [`server.mjs`](../server.mjs) (`GET /api/decision-trees` et `POST /api/clinical-search`, renvoyant `matchedDecisionTrees`) alimentent [`clinical/shared/dkg-rag.mjs`](../clinical/shared/dkg-rag.mjs) pour l’assistant clinique sur `pharmasoins.ca`.
