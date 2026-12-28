# Plan d’intervention — Incidents de confidentialité (Loi 25 / LRSSS)

**Version : 2026-12-28** · **Version web imprimable :** [`pharmasoins.ca/conformite-incidents`](https://pharmasoins.ca/conformite-incidents) · **Centre de conformité :** [`pharmasoins.ca/conformite`](https://pharmasoins.ca/conformite)

> **État :** guide opérationnel de gouvernance. Ce document ne constitue ni un avis juridique ni une décision automatisée de notification et ne remplace pas un conseiller juridique. Il couvre à la fois le plan public (serveur souverain Oracle VPS Montréal `ca-montreal-1` / Caddy / Node / SQLite WAL) et un incident local à la pharmacie. **Ne jamais consigner d’identifiants de patients, de justificatifs d’identification, de paquets chiffrés ni de journaux bruts dans un dépôt Git.**

### Références officielles du Québec

- **Registre des incidents de confidentialité (gabarit officiel, PDF)** —
  https://cdn-contenu.quebec.ca/cdn-contenu/adm/org/secretariat-institution-democratiques/protection-renseignements-personnels/gabarits-modeles/MOD_registre-incident.pdf
- **Commission d’accès à l’information du Québec (CAI) — Incidents de confidentialité et mesures de sécurité (entreprises privées)** —
  https://www.cai.gouv.qc.ca/protection-renseignements-personnels/information-entreprises-privees/incidents-confidentialite-mesures-securite-entreprises

---

## Plan d’intervention en 4 étapes

### 1. Contenir sans délai

- **Révoquer ou renouveler tout justificatif d’identification susceptible d’être exposé :** secrets du serveur web et du proxy à Montréal (`/etc/pharmasoins/web.env`, `/etc/pharmasoins/proxy.env` en permissions `0640`, `CQL_API_KEY`, `PUBLIC_INBOX_NOTIFY_TOKEN`, `REMOTE_VAULT_PEPPER`), clés API propres à la pharmacie (CQL, fournisseur SMS BYOK tel que Pingram Canada, ClickSend, VoIP.ms ou Telnyx, Resend, Stripe) ou tout secret d’un déploiement privé auto-hébergé.
- **Isoler le poste de travail ou le dossier de coffre local touché :** déconnecter le poste du réseau, verrouiller la session du système d’exploitation, fermer l’application et arrêter immédiatement tout client de synchronisation (OneDrive, Dropbox, Google Drive) avant toute copie.
- **Désactiver la fonction touchée plutôt que de laisser un chemin de confiance défectueux :** désactiver `CONSULTATION_CLOUD_ENABLED`, arrêter ou isoler la route concernée sur le serveur web (`deploy/oracle-vps/web-server.mjs`) ou le proxy (`pharmasoins-proxy`), couper le webhook de télécopie s’il est auto-hébergé, ou désactiver l’IA infonuagique et poursuivre en mode local hors ligne.
- **Préserver les preuves :** consigner l’heure UTC, le détecteur, le service touché, le symptôme et les mesures prises. Exporter uniquement le minimum de métadonnées techniques assainies (horodatage, code de statut HTTP, route, identifiant de requête). Ne pas supprimer les journaux, ne pas coller de texte chiffré ni de texte clinique dans un billet, et ne jamais réutiliser le secret d’un autre projet.

### 2. Évaluer le risque de préjudice sérieux

Documenter, pour chaque personne touchée et chaque catégorie de renseignements :

- **Sensibilité des renseignements :** l’incident vise-t-il des renseignements de santé, une note clinique, un diagnostic ou un numéro d’assurance maladie (RAMQ), ou uniquement des métadonnées techniques ou d’inscription ? Les renseignements de santé sont présumés sensibles.
- **Conséquences prévisibles :** vol d’identité, discrimination, atteinte à la réputation, préjudice financier ou risque pour la sécurité clinique si une note ou un suivi est altéré, perdu ou divulgué.
- **Probabilité d’utilisation malveillante :** les renseignements sont-ils exposés publiquement, à une personne interne non autorisée, ou uniquement dans un dépôt chiffré ? Le texte chiffré est-il lisible sans les clés de la pharmacie ?
- Consigner chaque facteur, la conclusion (**risque de préjudice sérieux : oui / non / inconnu**) et la personne ayant décidé. Si la réponse est « inconnu », traiter la situation comme présentant un risque jusqu’à preuve du contraire.

### 3. Notifier avec diligence en cas de risque de préjudice sérieux

- **Déclaration à la CAI :** si l’incident présente un risque de préjudice sérieux, le déclarer avec diligence à la Commission d’accès à l’information du Québec (CAI) au moyen du gabarit et des directives officiels ci-dessus.
- **Avis direct aux personnes touchées :** les informer sans délai, en langage clair et simple, de la nature de l’incident, des renseignements visés, des mesures prises pour réduire les risques et des gestes qu’elles peuvent poser.
- **Ministère de la Santé et des Services sociaux (MSSS) / Santé Québec :** vérifier si une obligation de signalement s’applique en vertu de la *Loi sur les renseignements de santé et de services sociaux* (LRSSS, RLRQ, c. R-22.1) pour un organisme du secteur de la santé, et consigner la conclusion.
- Si aucune notification n’est effectuée, consigner les motifs écrits et le décideur. Ne jamais promettre une suppression instantanée dans les sauvegardes d’un fournisseur tiers.

### 4. Consigner au registre et conserver

- Inscrire **tout** incident de confidentialité (même sans risque de préjudice sérieux) au registre privé des incidents de la pharmacie, à l’aide du gabarit officiel du Québec (`MOD_registre-incident.pdf`) et des champs ci-dessous.
- Conserver chaque entrée du registre pendant **au moins 5 ans après que la pharmacie a pris connaissance de l’incident**, avec les mesures correctives et la personne responsable.
- Assurer le suivi des mesures correctives jusqu’à leur achèvement, mettre à jour l’évaluation des facteurs relatifs à la vie privée (EFVP) ou les contrôles si une lacune systémique est constatée, et clore l’entrée avec une date.

---

## Les 30 premières minutes en détail (plan public — Oracle VPS Montréal `ca-montreal-1`)

1. **Contenir immédiatement.** Si un secret ou un jeton d’exploitation est potentiellement exposé, renouveler immédiatement les variables concernées dans `/etc/pharmasoins/web.env` ou `/etc/pharmasoins/proxy.env` (permissions `0640`), redémarrer les unités systemd concernées (`systemctl restart pharmasoins-web pharmasoins-proxy`) et, le cas échéant, révoquer la clé chez le fournisseur (CQL, Resend, Stripe). Ne jamais réutiliser le secret d’un autre projet.
2. **Consigner uniquement les faits.** Ouvrir une entrée dans le registre privé (hors Git) : identifiant d’incident, heure UTC de début, détecteur, service touché (`pharmasoins-web`, `pharmasoins-proxy`, `pharmasoins-mcp`, `caddy`, `sqlite-wal`, `courriel`), symptôme observé, mesures prises et intervenant. Ne jamais coller de données patients.
3. **Préserver les preuves.** Exporter uniquement le minimum de métadonnées techniques assainies (`journalctl`, horodatage, code HTTP, route). Ne jamais exporter d’enveloppe chiffrée, de jeton de récupération, de secret de connecteur ni de texte libre dans un canal non approuvé.
4. **Isoler la route touchée.** Si un point de terminaison public est compromis, désactiver la route concernée dans Caddy (`deploy/oracle-vps/Caddyfile.full`) ou arrêter le service affecté plutôt que de laisser actif un chemin d’écriture défectueux.
5. **Évaluer la nature de l’événement.** Déterminer s’il touche des renseignements personnels, des données cliniques (qui ne devraient jamais résider sur le serveur central), des justificatifs d’identification, uniquement la disponibilité, ou un faux accusé de réception. Ne pas qualifier un code HTTP `202` technique de livraison clinique confirmée.

---

## Incident local à la pharmacie

Les dossiers cliniques appartiennent à la pharmacie, jamais à la plateforme. En cas de vol d’ordinateur portable, de mot de passe de coffre partagé ou compromis, de dossier non protégé synchronisé par erreur vers un nuage public ou d’accès interne non autorisé, **le RPRP de la pharmacie assume le confinement, l’évaluation du risque de préjudice sérieux, les notifications et la tenue du registre**.

Pharmasoins peut fournir des faits techniques vérifiables (algorithmes de chiffrement utilisés, confirmation qu’aucune copie clinique centrale n’existe), mais ne peut pas notifier à la place d’une pharmacie qu’il ne contrôle pas. Questions techniques ou relatives à l’infrastructure publique : **confidentialite@pharmasoins.ca** (ne jamais envoyer d’identifiants de patients, de notes cliniques ni de mots de passe à cette adresse).

---

## Décisions du propriétaire et du RPRP (non automatisées ici)

- Déterminer si l’événement constitue un incident de confidentialité devant être consigné et notifié en vertu de la Loi 25 et de la LRSSS.
- Déterminer quelles personnes, pharmacies ou autorités (CAI, MSSS / Santé Québec, OPQ) doivent être avisées, et par qui.
- Décider s’il y a lieu de suspendre une fonctionnalité, de révoquer une clé BYOK ou de basculer en mode hors ligne strict.
- Déterminer quel fournisseur technique doit être avisé (Oracle Cloud `ca-montreal-1`, CQL Canada `privacy@cql.ca`, fournisseur SMS BYOK, Resend, Cloudflare DNS/courriel, GitHub).

---

## Rétablissement

- Redéployer uniquement à partir d’un commit revu et vérifié (`deploy/oracle-vps/deploy-web.sh`) ; appliquer toute migration SQLite WAL de manière non destructive après copie de sauvegarde.
- Confirmer que `https://pharmasoins.ca/healthz` retourne l’état sain attendu (`sqlite-wal`, zéro erreur) et que les routes hébergées désactivées (`SELF_HOSTED_MODE=false`) demeurent fermées.
- Confirmer le bon fonctionnement du coffre local, du mode hors ligne et des vérifications synthétiques avant la reprise normale.
- Une pharmacie déconnectée demeure déconnectée : ne jamais inventer de solution de repli clinique centrale ni afficher un message affirmant qu’une demande a été reçue par la pharmacie alors que ce n’est pas le cas.

---

## Gabarit du registre des incidents (privé, hors Git)

Utiliser le gabarit PDF officiel du Québec (`MOD_registre-incident.pdf`) pour le registre formel ; la liste ci-dessous représente le minimum interne à consigner (également accessible dans le registre intégré du tableau de bord local).

```text
Identifiant de l’incident :
Détecté à (UTC) :
Détecté par :
Services touchés :
Symptôme observé :
Renseignements personnels touchés ? oui / non / inconnu
Données cliniques touchées ? oui / non / inconnu (au centre : non)
Sensibilité (santé / inscription / justificatif d’identification / métadonnées) :
Conséquences prévisibles :
Probabilité d’usage malveillant :
Risque de préjudice sérieux ? oui / non / inconnu — décidé par :
Mesures de confinement + heure :
Justificatifs d’identification révoqués / renouvelés :
Emplacement des preuves (privé) :
Responsable / propriétaire avisé à :
Décision du RPRP :
Déclaration à la CAI effectuée ? oui / non / non requise — date / référence :
Personnes touchées avisées ? oui / non / non requise — date / méthode :
Signalement MSSS / Santé Québec vérifié ? oui / non / sans objet — conclusion :
Cause racine :
Mesures correctives + responsable :
Conservation jusqu’au (≥ 5 ans après prise de connaissance) :
Date de clôture :
```

**Aucun nom de patient, numéro de RAMQ, numéro de téléphone, réponse clinique, note, valeur de laboratoire, mot de passe ou jeton ne doit figurer dans ce registre.** Ce plan d’intervention est une aide pratique à la conformité et ne constitue pas un avis juridique.

---

## English summary

This operational playbook covers confidentiality incidents under Quebec **Law 25** and **LRSSS** for both the public Montréal Oracle VPS (`ca-montreal-1`, Caddy, Node, SQLite WAL) and pharmacy-local vaults. It follows the 4 statutory steps: (1) contain immediately and rotate credentials, (2) assess risk of serious harm (health information is presumptively sensitive), (3) notify the **CAI** (`cai.gouv.qc.ca`), affected individuals, and check MSSS / Santé Québec obligations when a risk of serious harm exists, and (4) log every incident in a private register (`MOD_registre-incident.pdf`) retained for **at least 5 years**. For public infrastructure inquiries: `confidentialite@pharmasoins.ca` (never send PHI by email). Practical compliance aid, not legal advice.
