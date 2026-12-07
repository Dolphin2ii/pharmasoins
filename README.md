# Pharmasoins

Plateforme gratuite et open source conçue au Québec par un pharmacien pour simplifier les consultations en pharmacie communautaire, la vaccination et les suivis cliniques — avec une architecture **100 % locale par défaut** (aucune base de données centrale de renseignements de santé).

*Free, open-source platform built in Quebec by a pharmacist to streamline community pharmacy consultations, vaccination workflows, and clinical follow-ups — using a **local-first, zero-central-patient-database** architecture.*

Licence : **Apache 2.0**

---

## Principes de confidentialité (Loi 25 · « Local-first »)

1. **Zéro compte patient et zéro stockage serveur :**
   Le patient remplit le formulaire directement dans son navigateur (offert en 8 langues avec traduction automatique en français pour le pharmacien). Les réponses génèrent un **code QR chiffré localement en AES-256-GCM** (`PSQ1:` avec NIP à 6 chiffres ou `PSV1:` destiné à la clé publique de la pharmacie) et un brouillon temporaire sans numéro RAMQ dans le navigateur du patient. Aucun serveur ne reçoit ni ne conserve les réponses cliniques.
2. **Lien de rappel courriel sans données de santé (`/api/email-receipt`) :**
   Le patient peut s’envoyer un courriel contenant uniquement un lien opaque de reprise ; ce courriel ne transporte jamais ses données cliniques ni son NIP.
3. **Coffre chiffré sous le contrôle exclusif de la pharmacie (`/tableau`) :**
   Chaque pharmacie conserve ses consultations, suivis, notes et dossiers de vaccination dans son propre coffre chiffré côté client (`PharmacyVault`, AES-256-GCM + PBKDF2 600 000 itérations) selon trois modes sans installation logicielle lourde :
   - **Navigateur local (IndexedDB)** pour démarrer immédiatement ;
   - **Dossier partagé chiffré** (*File System Access API* : OneDrive, NAS, lecteur réseau Windows) pour synchroniser plusieurs postes ;
   - **Serveur local LAN (`scripts/pharmacy-vault-server.mjs`)** pour les postes et tablettes/iPad au comptoir sur le réseau interne de la pharmacie.
4. **Sauvegardes chiffrées automatiques & restauration facile (`.psbackup.enc`) :**
   - Téléchargement en un clic d’une archive `.psbackup.enc` v2 (déchiffrable avec la phrase secrète de la pharmacie ou sa clé de récupération `PS-…`), ou archive portable v1 à phrase distincte.
   - Sauvegarde automatique planifiée vers un dossier choisi (disque local, NAS, OneDrive, Google Drive) avec rétention configurable (`on-change`, horaire, quotidienne ou au verrouillage) et points de reprise locaux chiffrés dans IndexedDB.
   - Restauration sécurisée avec prévisualisation, **point de reprise automatique avant restauration**, choix **Remplacer** ou **Fusionner**, migration entre navigateurs/dossiers et récupération directe depuis l’écran de verrouillage sur un nouvel ordinateur.
5. **Références cliniques ouvertes (`/mcp` & `/agent.html`) :**
   Serveur MCP public en lecture seule exposant le graphe de connaissances `aipharmagent` (sources OPQ, INESSS, RAMQ, Santé Canada DPD) — aucune donnée patient n’y transite.

---

## Structure du dépôt

- `site/` — Pages publiques statiques, formulaire patient (`intake.js`), lecture/remise QR (`remise.js`), coffre chiffré (`pharmacy-vault.js`, `vault-adapters.js`), tableau de bord pharmacie (`tableau.html`, `tableau.js`) et module de dons Stripe (`don.html`, `don.js`).
- `functions/` — Fonctions Cloudflare Pages (`/api/donate/checkout`, `/api/email-receipt`, `/api/ai/*`, `/mcp`, `/status`, `/relay/v1/*`).
- `clinical/shared/` — Moteur cryptographique WebCrypto (`vault-crypto.mjs`), helpers RAMQ, protocoles Loi 67, catalogue de références, domaine vaccination et assistant IA dé-identifié.
- `cloudflare/` — Schéma et Worker optionnel pour déploiements auto-hébergés privés.
- `relay/` & `connector/` — Briques d’auto-hébergement privées pour connecteur local ou relais dédié.
- `scripts/` — Génération `dist/` (`build-pages.mjs`), serveur LAN (`pharmacy-vault-server.mjs`), ingestion de sources publiques et vérification CI.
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
