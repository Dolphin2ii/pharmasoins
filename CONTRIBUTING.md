# Contribuer à PharmaSoins / Contributing to PharmaSoins

Merci de contribuer à **PharmaSoins** — une plateforme québécoise **gratuite à perpétuité, open source (licence Apache 2.0), sans verrouillage fournisseur et à zéro donnée patient sur nos serveurs**.

Thank you for contributing to **PharmaSoins** — a **free-forever, Apache 2.0 open-source, zero-vendor-lock-in Québec pharmacy platform where patient data never leaves the pharmacy's local work computer**.

---

## Principes non négociables / Non-negotiable guardrails

1. **Aucune donnée patient sur les serveurs PharmaSoins :** Le site Web et le relais central ne conservent que les renseignements **publics** des pharmacies (nom, téléphone, télécopieur, adresse, heures d’ouverture) et des enveloppes chiffrées temporaires supprimées dès livraison. Ne soumettez **jamais** de données patient réelles, numéros d’assurance maladie (RAMQ), ordonnances réelles ou captures nominatives dans une issue, une PR, un jeu d’essai ou un appel MCP.
2. **Logiciel libre, sans verrouillage :** Toute pharmacie ou personne contributrice doit pouvoir forker le dépôt, auditer chaque ligne de code et exécuter sa propre instance locale (avec son propre coffre chiffré local) sans dépendre de nos serveurs ni d’aucune IA commerciale.
3. **Droits d’auteur des sources tierces :** La licence Apache 2.0 couvre le code et les schémas originaux de PharmaSoins. Ne copiez jamais intégralement des fiches sous droits d’auteur (ABCPQ, OPQ, INESSS, CPS, etc.) ; appuyez plutôt chaque règle clinique sur des paramètres structurés et des références URL officielles vérifiables.
4. **Dénomination :** Utilisez **PharmaSoins** et **PharmaSoins context graph** dans toute nouvelle documentation visible par l’utilisateur.

---

## Démarrage rapide (Fork & exécution locale)

Prérequis : Node.js 20+ (CI sur Node 22). Pour les outils PDF/OCR du serveur graphe uniquement : `pdftotext`, `pdfinfo`, `pdftoppm` et `tesseract`.

```bash
git clone https://github.com/<votre-compte>/pharmasoins.git
cd pharmasoins
npm ci
npm run check         # vérification syntaxique et build statique dist/
npm run preview:8795  # prévisualisation locale (données synthétiques)
```

### Exécuter les tests localement

- **Suite Web / consultation / relais (compatible Windows, macOS et Linux) :**
  ```bash
  node --test test/site.test.mjs test/pages-build.test.mjs test/public-ux.test.mjs test/clinical-metrics.test.mjs test/consultation-handoff.test.mjs test/consultation-s4.test.mjs test/consultation-s5a.test.mjs test/don-checkout.test.mjs
  ```
- **Suite CI complète (Linux / Ubuntu, requiert `poppler-utils` et `/usr/bin/flock`) :**
  ```bash
  npm run test:ci
  ```

---

## Comment les pharmaciens peuvent contribuer (sans savoir programmer)

1. **Proposer ou corriger une règle clinique (PL 67, PL 41, PL 31) ou un code RAMQ :**
   - Ouvrez une issue avec le modèle **Mise à jour clinique / règle RAMQ** en citant la source officielle (INESSS, OPQ, RAMQ, Santé Canada, LégisQuébec) et sa date d’entrée en vigueur, **ou**
   - Soumettez une Pull Request modifiant les fichiers JSON sous `protocols/` (lorsqu’activés) sans aucune donnée nominative.
2. **Signaler un bogue d’interface ou d’accessibilité (FR / EN) :**
   - Ouvrez une issue **Bug report** avec étapes de reproduction et données strictement fictives.
3. **Améliorer la documentation ou les guides de déploiement local / MCP :**
   - Modifiez `docs/` et vérifiez avec `git diff --check` et `npm run check`.

---

## Liste de contrôle avant d’ouvrir une Pull Request

- [ ] Aucun secret, jeton, mot de passe ou donnée patient réelle (utilise uniquement des données synthétiques).
- [ ] Aucune donnée patient persistée en clair côté site Web, Worker ou base D1 centrale.
- [ ] Aucun texte tiers protégé copié sans droit de réutilisation explicite.
- [ ] Fin de ligne LF et zéro espace superflue (`git diff --check` vide).
- [ ] `npm run check` et les tests pertinents passent localement.
