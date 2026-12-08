# Pharmasoins

Plateforme gratuite et open source conçue au Québec par un pharmacien pour simplifier les consultations en pharmacie communautaire, la vaccination et les suivis cliniques — avec une architecture **locale par défaut** : les données cliniques restent dans le dossier de la pharmacie, jamais sur les serveurs de Pharmasoins.

*Free, open-source platform built in Quebec by a pharmacist to streamline community pharmacy consultations, vaccination workflows, and clinical follow-ups — using a **local-folder-first, zero-central-patient-database** architecture.*

Licence : **Apache 2.0**

---

## Principes de confidentialité (Loi 25 · « local-first »)

1. **Aucun compte web central, aucun stockage patient chez Pharmasoins :**
   Le patient remplit le formulaire directement dans son navigateur (offert en 8 langues avec traduction automatique en français pour le pharmacien). Les réponses génèrent un **code QR chiffré localement en AES-256-GCM** (`PSQ1:` avec NIP à 6 chiffres ou `PSV1:` destiné à la clé publique de la pharmacie) et un brouillon temporaire sans numéro RAMQ. Aucun serveur Pharmasoins ne reçoit ni ne conserve les réponses cliniques.
2. **Lien de rappel courriel sans données de santé (`/api/email-receipt`) :**
   Le patient peut s’envoyer un courriel contenant uniquement un lien opaque de reprise ; ce courriel ne transporte jamais ses données cliniques ni son NIP.
3. **Dossier local chiffré sous le contrôle exclusif de la pharmacie (`/tableau`) :**
   Chaque pharmacie conserve ses consultations, suivis, notes et dossiers de vaccination dans son propre dossier chiffré côté client (`PharmacyVault`, AES-256-GCM + PBKDF2 600 000 itérations). Aucun logiciel lourd n’est requis :
   - **Dossier partagé local** (*File System Access API*) : la pharmacie ouvre directement le dossier partagé situé sur son serveur interne, son NAS ou OneDrive depuis **Chrome, Edge ou Brave**, et synchronise plusieurs postes sans compte web central ;
   - **Stockage navigateur (IndexedDB)** pour démarrer immédiatement sur un poste unique ;
   - **Serveur LAN optionnel (`scripts/pharmacy-vault-server.mjs`)** pour les postes et tablettes/iPad au comptoir sur le réseau interne de la pharmacie.
4. **Sauvegardes chiffrées automatiques & restauration facile (`.psbackup.enc`) :**
   - Téléchargement en un clic d’une archive `.psbackup.enc` v2 (déchiffrable avec la phrase secrète de la pharmacie ou sa clé de récupération `PS-…`), ou archive portable v1 à phrase distincte.
   - Sauvegarde automatique planifiée vers un dossier choisi (disque local, NAS, OneDrive, Google Drive) avec rétention configurable (`on-change`, horaire, quotidienne ou au verrouillage) et points de reprise locaux chiffrés dans IndexedDB.
   - Restauration sécurisée avec prévisualisation, **point de reprise automatique avant restauration**, choix **Remplacer** ou **Fusionner**, migration entre navigateurs/dossiers et récupération directe depuis l’écran de verrouillage sur un nouvel ordinateur.
5. **Accès distant chiffré en option (Option A) :**
   Voir la section « Accès distant chiffré (Option A) » ci-dessous. Il est **désactivé par défaut** et ne s’active qu’après un choix explicite dans **Paramètres**.

---

## Accès distant chiffré (Option A)

Pour les pharmacies qui souhaitent consulter leur dossier local à distance, Pharmasoins propose une **Option A** de synchronisation chiffrée à connaissance nulle (zero-knowledge), entièrement facultative :

- **Points de terminaison `/api/remote-vault/*`** : le navigateur conserve les clés ; le serveur ne reçoit que des blobs chiffrés et ne peut jamais lire les données cliniques.
- **Cloudflare D1** pour les métadonnées chiffrées et **R2 optionnel** pour les instantanés/objets chiffrés plus volumineux.
- **Mise en place assistée** via `scripts/setup-remote-vault-cloudflare.mjs` (modes `--check`, `--generate-pepper`, `--apply` avec `--with-r2`).
- **Désactivé par défaut** : tant que l’opérateur n’a pas configuré D1/R2 et activé l’option dans **Paramètres**, les points de terminaison répondent de façon sécurisée (`configured: false`) et aucune donnée ne quitte le poste.

---

## Services serveur optionnels

Tous les services ci-dessous sont facultatifs et n’exposent jamais de données patient identifiantes.

- **Autocomplétion d’adresses et de pharmacies — Google Places API (New) :**
  `/api/places/search` et `/api/places/detail` gardent la clé `GOOGLE_PLACES_API_KEY` strictement côté serveur et permettent aux dossiers locaux comme aux formulaires cloud de rechercher des pharmacies et adresses du Québec, en même origine.
- **IA clinique zéro-PII & BYOK :**
  Les routes `/api/ai/*` (assistance, analyse, questions, traduction, statut) fonctionnent sans données identifiantes et prennent en charge **Bring Your Own Key (BYOK)** pour que la pharmacie utilise son propre fournisseur de modèle.
- **MCP public en lecture seule & graphe de connaissances DKG `pharmasoins` :**
  `/mcp` expose un serveur MCP public en lecture seule (`server.mjs`, `pharmasoins-graph.mjs`) sur le graphe de connaissances `pharmasoins` (sources OPQ, INESSS, RAMQ, Santé Canada DPD). Le graphe archive `aipharmagent` demeure accessible en lecture seule à titre d’archive historique — aucune donnée patient n’y transite.

---

## Parcours et routes principales

- `/patient` — accueil et parcours patient.
- `/formulaire` — formulaire de consultation / demande.
- `/professionnel` — espace pharmacie et équipe (la route héritée `/equipe` redirige vers `/professionnel`).
- `/tableau` — tableau de bord pharmacie et dossier local chiffré.
- `/demandes` — file des demandes et suivis.
- `/connexion` — connexion de l’équipe pharmacie.
- `/faq` — questions fréquentes.
- `/documents` — documents et références.
- `/don` — soutien au projet (dons Stripe).

---

## Structure du dépôt

- `site/` — Pages publiques statiques, formulaire patient (`intake.js`), lecture/remise QR (`remise.js`), dossier chiffré local (`pharmacy-vault.js`, `vault-adapters.js`), tableau de bord pharmacie (`tableau.html`, `tableau.js`) et module de dons Stripe (`don.html`, `don.js`).
- `functions/` — Fonctions Cloudflare Pages (`/api/donate/*`, `/api/email-receipt`, `/api/places/*`, `/api/ai/*`, `/api/remote-vault/*`, `/mcp`, `/status`, `/relay/v1/*`).
- `clinical/shared/` — Moteur cryptographique WebCrypto (`vault-crypto.mjs`), helpers RAMQ, protocoles Loi 67, catalogue de références, domaine vaccination et assistant IA dé-identifié.
- `cloudflare/` — Schéma et Worker optionnel (dont D1/R2 pour l’accès distant) pour déploiements auto-hébergés privés.
- `relay/` & `connector/` — Briques d’auto-hébergement privées pour connecteur local ou relais dédié.
- `scripts/` — Génération `dist/` (`build-pages.mjs`), serveur LAN (`pharmacy-vault-server.mjs`), configuration de l’accès distant (`setup-remote-vault-cloudflare.mjs`), ingestion de sources publiques et vérification CI.
- `docs/` — Documentation d’architecture, de sécurité, de conformité et d’intégration MCP.
- `test/` — Tests unitaires Node (`node --test`) et suites navigateur Playwright.

---

## Développement local et vérification

Prérequis : **Node.js 22+**.

```sh
# 1. Installer les dépendances
npm install

# 2. Vérifier la syntaxe JS et générer dist/
npm run check

# 3. Lancer la suite de tests CI
npm run test:ci

# 4. Aperçu local du site statique
node scripts/local-preview.mjs
```

Pour lancer l’ensemble des vérifications navigateur Playwright :

```sh
node test/browser-check.mjs
node test/redesign-browser.mjs
node test/ai-intake-browser.mjs
node test/vault-sync-browser.mjs
node test/consultation-handoff-browser.mjs
node test/consultation-s4-browser.mjs
node test/consultation-s5a-browser.mjs
```

---

## Variables d’environnement

Consultez [`.env.example`](.env.example) pour la liste des variables de configuration (aucun secret n’est versionné dans le dépôt).

---

## Avertissement clinique

Pharmasoins organise les renseignements fournis par le patient et facilite l’accès aux sources officielles. Il ne pose aucun diagnostic, ne constitue pas un avis médical ni un triage d’urgence et ne transmet aucune réclamation à la RAMQ. Le pharmacien demeure seul responsable de l’évaluation clinique au comptoir. En cas d’urgence : **911**. Situations non urgentes : **Info-Santé 811**.

Pour toute question ou signalement : [`SECURITY.md`](SECURITY.md) · [`CONTRIBUTING.md`](CONTRIBUTING.md).
