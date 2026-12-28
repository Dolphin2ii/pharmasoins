# Procédure de demande d’accès, de rectification et de portabilité (Loi 25 / LRSSS)

**Version : 2026-12-28** · **Version web imprimable :** [`pharmasoins.ca/conformite-incidents#droits`](https://pharmasoins.ca/conformite-incidents#droits) · **Centre de conformité :** [`pharmasoins.ca/conformite`](https://pharmasoins.ca/conformite)

> **État :** procédure opérationnelle de gouvernance pour le site public `pharmasoins.ca` et gabarit pratique pour les pharmacies utilisatrices. Ce document ne certifie pas la conformité juridique et ne remplace ni le responsable de la protection des renseignements personnels (RPRP) ni un conseiller juridique.

---

## 1. À qui s’adresser

- **Pour un dossier patient (consultation, note clinique, suivi, vaccination) :** adressez-vous directement à la **pharmacie qui détient votre dossier local** (et à son RPRP). Le site public `pharmasoins.ca` ne conserve **aucune base centrale de dossiers patients** et ne peut ni consulter, ni corriger, ni exporter un dossier clinique de pharmacie.
- **Pour vos réponses encore présentes dans votre navigateur (patient) :** vous pouvez les consulter, les modifier ou les effacer directement depuis votre appareil en tout temps.
- **Pour le site public `pharmasoins.ca` (commentaires produits, questions sur le site, métadonnées publiques) :**
  - **Responsable de la protection des renseignements personnels (RPRP) — Projet Pharmasoins (pharmacien responsable du projet)**
  - Courriel confidentialité et droits : **`confidentialite@pharmasoins.ca`**
  - Questions générales (non confidentielles) : **`contact@pharmasoins.ca`**
- **Rappel de sécurité :** le courriel est un canal général seulement. Indiquez toujours au demandeur de **ne jamais envoyer par courriel** de renseignements de santé, de numéro d’assurance maladie (RAMQ), de date de naissance ni de documents cliniques.

---

## 2. Réception et consignation de la demande

1. Consigner chaque demande dans un **registre privé, hors de ce dépôt Git** (les pharmacies disposent aussi d’un registre des demandes d’accès avec suivi du délai légal de **30 jours** dans `/tableau` → **Paramètres → Dossier & sauvegardes**) : date de réception, canal, type de demande (accès / rectification / portabilité / retrait / autre), coordonnées du demandeur, personne responsable assignée et date d’échéance légale (**30 jours civils** à compter de la réception). Ne copier aucun contenu clinique dans le registre.
2. Accuser réception par écrit sans délai. Préciser qu’une vérification d’identité est requise avant toute communication et qu’aucun renseignement clinique ne sera transmis à une adresse non vérifiée.

---

## 3. Vérification de l’identité

- Utiliser une méthode proportionnée et documentée, adaptée à la nature des renseignements demandés.
- **Pour une demande concernant une pharmacie :** vérifier auprès des coordonnées officielles de l’établissement déjà consignées ou d’une source officielle indépendante (p. ex. tableau de l’Ordre des pharmaciens du Québec [OPQ] ou Registre des entreprises du Québec [REQ]).
- **Pour un patient :** rappeler immédiatement que Pharmasoins ne détient aucun dossier clinique central et rediriger le patient vers la pharmacie qui contrôle son dossier local. Ne jamais demander au patient d’envoyer son numéro RAMQ ou des détails cliniques par courriel.
- Si l’identité du demandeur ne peut être vérifiée de façon satisfaisante, consigner le refus et son motif au registre. Ne jamais divulguer ni rectifier de renseignements sur une demande non vérifiée.

---

## 4. Traitement de la demande

- **Accès :** pour le site public, fournir uniquement les métadonnées ou échanges non cliniques détenus par le projet public (jamais de dossier clinique de pharmacie). Masquer les renseignements concernant une autre personne ainsi que tout secret ou jeton technique. Pour un dossier local, la pharmacie répond selon la Loi 25 et la LRSSS.
- **Rectification :** corriger les faits inexacts seulement après vérification documentée. Ne pas réécrire un journal d’audit historique ; consigner la rectification, sa date et l’auteur.
- **Portabilité :** fournir, lorsque la loi s’applique, une copie structurée et couramment utilisée (JSON/CSV) des renseignements technologiques informatisés recueillis auprès du demandeur. La portabilité d’un dossier clinique est un processus local relevant de la pharmacie (export local chiffré ou imprimable dans `/tableau`).
- **Retrait ou suppression :** un retrait met fin à l’usage ou à la publication concernée. La suppression de preuves historiques peut toutefois entrer en conflit avec l’obligation légale de conservation (p. ex. 5 ans pour un registre d’incidents, ou délais réglementaires de l’OPQ pour un dossier pharmacologique) ; le RPRP statue et consigne les motifs. Ne jamais promettre une suppression instantanée des sauvegardes chiffrées d’un tiers.

---

## 5. Délai légal de réponse (30 jours) et consignation

- **Délai statutaire au Québec :** répondre par écrit au plus tard dans les **30 jours** suivant la réception de la demande (article 32 de la *Loi sur la protection des renseignements personnels dans le secteur privé* [Loi 25] ; articles 99 à 103 de la *Loi sur les renseignements de santé et de services sociaux* [LRSSS] pour les organismes de santé), en indiquant les motifs de tout refus et le droit de recours devant la **Commission d’accès à l’information du Québec (CAI)**.
- Conserver un journal privé minimal (hors Git) : identifiant de la demande, date de réception, date d’échéance (J+30), méthode de vérification d’identité, décision, canal de réponse et date de clôture. Aucun contenu clinique ni justificatif d’identification ne doit y figurer.

---

## 6. Escalade et recours

Les demandes non résolues, les incidents présumés et toute question complexe concernant le site public sont transmis au responsable de la protection des renseignements personnels à **`confidentialite@pharmasoins.ca`** et, au besoin, à un conseiller juridique. Il n’existe aucune approbation automatisée ni divulgation clinique en libre-service.

Toute personne peut également déposer une demande d’examen de mésentente ou une plainte auprès de la **Commission d’accès à l’information du Québec (CAI)** : https://www.cai.gouv.qc.ca/.

---

## English summary

Under Quebec **Law 25** (s. 32) and **LRSSS**, access, correction, and portability requests must receive a written response within **30 days** of receipt, after proportionate identity verification. Because `pharmasoins.ca` holds **no central patient database**, patient clinical record requests must be directed to the local pharmacy (which includes a built-in 30-day request tracker in `/tableau`). For public website privacy inquiries only, contact the project privacy officer at `confidentialite@pharmasoins.ca` (general inquiries: `contact@pharmasoins.ca`) — never send health information, RAMQ numbers, or clinical attachments by email.
