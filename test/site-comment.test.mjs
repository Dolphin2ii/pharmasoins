import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';

const site = new URL('../site/', import.meta.url);
const page = await readFile(new URL('comment.html', site), 'utf8');
const home = await readFile(new URL('index.html', site), 'utf8');
const styles = await readFile(new URL('styles.css', site), 'utf8');
const llms = await readFile(new URL('llms.txt', site), 'utf8');
const license = await readFile(new URL('../LICENSE', import.meta.url), 'utf8');

const ids = (html) => [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);

test('page d’explication : langue, titre, canonique et structure', () => {
  assert.match(page, /<html lang="fr-CA">/);
  assert.match(page, /<title>Comment fonctionne AI PharmAgent \| Pharmacie au Québec<\/title>/);
  assert.match(page, /<link rel="canonical" href="https:\/\/aipharmagent\.com\/comment\.html">/);
  assert.match(page, /<meta name="description" content="Un projet gratuit et collaboratif/);
  assert.equal((page.match(/<h1\b/g) || []).length, 1);
  assert.match(page, /<main id="main"[^>]*tabindex="-1"/);
  assert.match(page, /class="skip" href="#main"/);
  assert.match(page, /<a class="mark" href="\/"/);
  const pageIds = ids(page);
  assert.equal(new Set(pageIds).size, pageIds.length, 'IDs must be unique');
  for (const id of ['main', 'pour-qui', 'pourquoi', 'enjeux', 'fonctionnement', 'sources', 'collaboration', 'confidentialite']) {
    assert.ok(pageIds.includes(id), `missing #${id}`);
  }
  for (const [, target] of page.matchAll(/href="#([^"]+)"/g)) assert.ok(pageIds.includes(target), `unresolved #${target}`);
});

test('accueil : liens d’explication et cibles internes valides', () => {
  const pageIds = ids(page);
  const homeIds = ids(home);
  for (const [, target] of home.matchAll(/href="\/comment\.html#([^"]+)"/g)) assert.ok(pageIds.includes(target), `unresolved /comment.html#${target}`);
  for (const [, target] of page.matchAll(/href="\/#([^"]+)"/g)) assert.ok(homeIds.includes(target), `unresolved /#${target}`);
  assert.match(home, /<a href="\/comment\.html">Comment ça fonctionne<\/a>/);
  assert.match(home, /href="\/comment\.html#fonctionnement"/);
  assert.match(home, /href="\/comment\.html#pour-qui"/);
  assert.match(home, /href="\/comment\.html#pourquoi"/);
  assert.match(home, /href="\/comment\.html#enjeux"/);
  assert.match(home, /href="\/comment\.html#collaboration"/);
  for (const id of ['patient', 'professionnel', 'agent', 'obsidian']) assert.ok(homeIds.includes(id), `missing home #${id}`);
  assert.match(home, /https:\/\/aipharmagent\.com\/mcp/);
  assert.match(home, /contextGraphId vaut exactement aipharmagent/);
  assert.match(home, /href="\/writer"/);
  assert.match(home, /Démonstration fictive/);
});

test('statut automatique, vérification humaine et évaluation du pharmacien', () => {
  for (const [name, html] of [['accueil', home], ['explication', page]]) {
    assert.match(html, /automatically curated; not human verified/, name);
    assert.match(html, /organisé automatiquement, sans vérification humaine/, name);
    assert.match(html, /vérification humaine[^<]{0,80}distincte/, name);
    assert.match(html, /pharmacien[^<]{0,120}applicabilité/, name);
  }
  assert.doesNotMatch(home, /mémoire clinique partagée est encore vide/);
  assert.doesNotMatch(home, /Aucune référence clinique révisée n’y est accessible/);
  assert.doesNotMatch(home, /Seule une approbation humaine nominative/);
  assert.match(home, /publication dans la mémoire partagée est automatique et conditionnelle/);
});

test('mémoire privée, mémoire partagée et absence de brouillons', () => {
  for (const html of [home, page]) {
    assert.match(html, /mémoire de travail privée/);
    assert.match(html, /mémoire partagée/);
    assert.match(html, /brouillons privés/);
  }
  assert.match(home, /aucune donnée patient dans les outils MCP ou le Web/);
  assert.match(home, /<textarea id="prompt" readonly/);
  assert.match(home, /ni agenda, ni écriture au dossier, ni facturation/);
  assert.match(page, /sans données patient/);
  assert.match(page, /ne reçoit pas de demande de soins ou de rappel/);
  assert.match(page, /ne transmet aucune réclamation/);
});

test('licence MIT locale, intention de partage et droits de tiers', () => {
  assert.match(license, /^MIT License/);
  assert.match(license, /Copyright \(c\) 2026 brxtrac and AI PharmAgent contributors/);
  assert.match(license, /Permission is hereby granted, free of charge/);
  assert.match(license, /THE SOFTWARE IS PROVIDED "AS IS"/);
  assert.match(license, /Third-party documents,\s+excerpts and other content retain their own terms/);
  assert.match(page, /licence MIT locale/);
  assert.match(page, /Aucun dépôt public de code n’est annoncé/);
  assert.match(page, /ne s’applique pas automatiquement aux documents et extraits de tiers/);
  assert.match(llms, /licence MIT locale/);
  assert.match(llms, /Aucun dépôt public de code n’est annoncé/);
  for (const text of [home, page, llms]) assert.doesNotMatch(text, /github\.com|gitlab\.com|href="\/LICENSE"/i);
});

test('sources classées : extraits publiés, cibles de collecte et références externes', () => {
  assert.match(page, /Extraits choisis, déjà publiés et retrouvés/);
  assert.match(page, /vérification datée du 4 novembre 2026/);
  assert.match(page, /et non sur tous les documents de ces organismes/);
  assert.match(page, /ne garantit pas leur disponibilité actuelle/);
  assert.match(page, /Cibles de collecte délimitées/);
  assert.match(page, /Ressources externes de référence seulement/);
  assert.match(page, /non intégrée/);
  assert.match(page, /Un lien accessible ne prouve ni une affiliation, ni une approbation, ni que la source a été intégrée, ni un droit de réutilisation clinique/);
  for (const name of ['INSPQ', 'APES', 'RUSHGQ', 'Santé Canada', 'PubMed']) assert.ok(page.includes(name), name);
  assert.match(page, /il n’émet pas de lignes directrices québécoises/);
  for (const html of [home, page]) {
    assert.doesNotMatch(html, /remboursement garanti|réclamation garantie|gains de temps mesurés/i);
    assert.doesNotMatch(html, /(?:^|[^\d])(?:19|221|672)\s+(?:entités|références|extraits)/i);
  }
  assert.match(page, /ne détecte pas les actes facturables/);
  assert.match(page, /absence de résultat ne prouve ni qu’un acte est permis ni qu’il est interdit/);
});

test('mission et parcours patient restent des visées, sans transmission', () => {
  assert.match(page, /soutienne durablement le bénéfice aux patients/);
  assert.match(page, /pas d’un résultat mesuré/);
  assert.match(page, /synthèse structurée remise au pharmacien et une orientation vers celui-ci/);
  assert.match(page, /démonstration actuelle est fictive, ne transmet rien/);
  assert.match(page, /ne réserve aucun rendez-vous/);
});

test('références externes présentées comme des références', () => {
  for (const url of [
    'https://www.opq.org/',
    'https://www.inesss.qc.ca/',
    'https://msss.gouv.qc.ca/professionnels/vaccination/protocole-d-immunisation-du-quebec-piq',
    'https://www.legisquebec.gouv.qc.ca/fr/document/lc/P-10',
    'https://www.ramq.gouv.qc.ca/fr/professionnels/pharmacien-pharmacienne/manuel-pharmaciens',
    'https://reclamacie.com/',
    'https://www.apesquebec.org/',
    'https://rushgq.org/',
    'https://pubmed.ncbi.nlm.nih.gov/',
  ]) assert.ok(page.includes(url), url);
  assert.match(page, /ressource complémentaire, non officielle/);
  assert.match(page, /Un lien accessible ne prouve ni une affiliation, ni une approbation/);
  assert.match(page, /historique; elles ne prouvent pas l’applicabilité actuelle/);
  assert.match(page, /ne sont pas tous vérifiés dans la base/);
});

test('avis de confidentialité : droits, cadres applicables et non-garanties', () => {
  for (const text of ['30 jours', 'EFVP', 'Loi 25', 'LRSSS', 'PIPEDA', 'hors Québec', 'responsable de la protection des renseignements personnels']) assert.ok(page.includes(text), text);
  assert.match(page, /ne se déclare pas conforme à la Loi 25 ou à la LRSSS/);
  assert.match(page, /ni hébergé au Québec, ni chiffré de bout en bout/);
  assert.match(page, /TLS et le chiffrement au repos ne sont pas du chiffrement de bout en bout/);
  assert.doesNotMatch(page, /certification (?:Loi 25|LRSSS|HIPAA|RGPD)|chiffrement de bout en bout garanti|garantie de non-entraînement/i);
});

test('page sans script, formulaire ni ressource tierce', () => {
  assert.doesNotMatch(page, /<script|fetch\(|XMLHttpRequest|sendBeacon|analytics/i);
  assert.doesNotMatch(page, /<link[^>]+rel="stylesheet"[^>]+href="(?:https?:)?\/\//i);
  assert.doesNotMatch(page, /<form|<input|<textarea|<select/i);
  assert.doesNotMatch(page, /patient-demo\.html|\.zip|releases/i);
  assert.doesNotMatch(page, /@import|fonts\.googleapis|cdn\./i);
  assert.match(page, /<link rel="stylesheet" href="\/styles\.css\?v=20261104-comment-1">/);
  assert.match(styles, /\.comment \.comment-intro/);
});
