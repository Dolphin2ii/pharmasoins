import { readFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';

const site = new URL('../site/', import.meta.url);
const page = await readFile(new URL('documents.html', site), 'utf8');
const home = await readFile(new URL('index.html', site), 'utf8');
const patient = await readFile(new URL('patient.html', site), 'utf8');
const professional = await readFile(new URL('professionnel.html', site), 'utf8');
const agent = await readFile(new URL('agent.html', site), 'utf8');
const styles = await readFile(new URL('styles.css', site), 'utf8');
const llms = await readFile(new URL('llms.txt', site), 'utf8');
const license = await readFile(new URL('../LICENSE', import.meta.url), 'utf8');

const ids = (html) => [...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);

test('page d’explication : langue, titre, canonique et structure', () => {
  assert.match(page, /<html lang="fr-CA">/);
  assert.match(page, /<title>Documents \| PharmaSoins<\/title>/);
  assert.match(page, /<link rel="canonical" href="https:\/\/pharmasoins\.ca\/documents">/);
  assert.match(page, /<meta name="description" content="Préparer sa consultation, comprendre les références/);
  assert.equal((page.match(/<h1\b/g) || []).length, 1);
  assert.match(page, /<main id="main"[^>]*tabindex="-1"/);
  assert.match(page, /class="skip" href="#main"/);
  assert.match(page, /<a class="mark" href="\/"/);
  const pageIds = ids(page);
  assert.equal(new Set(pageIds).size, pageIds.length, 'IDs must be unique');
  for (const id of ['main', 'pour-qui', 'questions', 'fonctionnement', 'sources', 'collaboration', 'confidentialite']) {
    assert.ok(pageIds.includes(id), `missing #${id}`);
  }
  for (const [, target] of page.matchAll(/href="#([^"]+)"/g)) assert.ok(pageIds.includes(target), `unresolved #${target}`);
});

test('accueil : entrées d’audience et liens d’explication résolus', () => {
  const pageIds = ids(page);
  const homeIds = ids(home);
  const professionalIds = ids(professional);
  const audience = { 'patient.html': patient, 'professionnel.html': professional, 'agent.html': agent };
  // Every /documents.html#fragment on any public page resolves to an explanation section.
  for (const html of [home, patient, professional, agent]) {
    for (const [, target] of html.matchAll(/href="\/documents\.html#([^"]+)"/g)) assert.ok(pageIds.includes(target), `unresolved /documents.html#${target}`);
  }
  // The landing page keeps only the three choice anchors, so /#patient, /#professionnel and /#agent still resolve.
  for (const [, target] of page.matchAll(/href="\/#([^"]+)"/g)) assert.ok(homeIds.includes(target), `unresolved /#${target}`);
  // A fragment into an audience page resolves on that page.
  for (const [, name, target] of page.matchAll(/href="\/([a-z]+\.html)#([^"]+)"/g)) {
    assert.ok(audience[name] && ids(audience[name]).includes(target), `unresolved /${name}#${target}`);
  }
  assert.match(home, /<a href="\/documents\.html">Documents<\/a>/);
  // The five explanation links left the landing page; their sections all remain, and the audience pages carry the live ones.
  for (const id of ['fonctionnement', 'pour-qui', 'questions', 'collaboration']) assert.ok(pageIds.includes(id), `missing /documents.html#${id}`);
  assert.match(agent, /href="\/documents\.html#fonctionnement"/);
  assert.doesNotMatch(patient, /#pour-qui|À qui s’adresse le projet/);
  for (const id of ['patient', 'professionnel', 'comment-ca-marche', 'pl67', 'a-propos']) assert.ok(homeIds.includes(id), `missing home #${id}`);
  assert.ok(!professionalIds.includes('obsidian'), 'retired professionnel #obsidian must not return');
  assert.match(agent, /https:\/\/pharmasoins\.ca\/mcp/);
  assert.match(agent, /contextGraphId vaut exactement aipharmagent/);
  assert.doesNotMatch(home, /href="\/writer"/);

});

test('statut automatique, vérification humaine et évaluation du pharmacien', () => {
  // The labelling and limit wording moved from the one-page landing to the agent and professional pages.
  for (const [name, html] of [['explanation', page], ['agent', agent]]) {
    assert.match(html, /automatically curated; not human verified/, name);
    assert.match(html, /organisé automatiquement, sans vérification humaine/, name);
    assert.match(html, /vérification humaine[^<]{0,80}distincte/, name);
    assert.match(html, /pharmacien[^<]{0,120}applicabilité/, name);
  }
  assert.match(professional, /automatically curated; not human verified/);
  assert.match(professional, /vérification humaine[^<]{0,80}distincte/);
  assert.match(professional, /pharmacien[^<]{0,120}applicabilité/);
  for (const html of [home, patient, professional, agent]) {
    assert.doesNotMatch(html, /mémoire clinique partagée est encore vide/);
    assert.doesNotMatch(html, /Aucune référence clinique révisée n’y est accessible/);
    assert.doesNotMatch(html, /Seule une approbation humaine nominative/);
  }
  assert.match(page, /Un contenu inconnu, non étayé ou bloqué reste privé/);
});

test('mémoire privée, mémoire partagée et absence de brouillons', () => {
  assert.match(page, /mémoire de travail privée/);
  for (const html of [agent, page]) assert.match(html, /mémoire partagée/);
  for (const html of [agent, page]) assert.match(html, /brouillons privés/);
  assert.match(agent, /aucune donnée patient dans les outils MCP ou le Web/);
  assert.match(agent, /<textarea id="prompt" readonly/);
  assert.match(agent, /ni agenda, ni écriture au dossier, ni facturation/);
  assert.match(page, /les données patient y sont interdites/);
  assert.match(page, /Ancien formulaire de demande d’inscription manuelle/);
  assert.match(page, /Relais chiffré pour les invitations/);
  assert.match(page, /ne transmet aucune réclamation/);
});

test('licence Apache 2.0, collaboration ouverte et droits de tiers', () => {
  assert.match(license, /^\s*Apache License\b/);
  assert.match(license, /Version 2\.0, January 2004/);
  assert.match(license, /http:\/\/www\.apache\.org\/licenses\/LICENSE-2\.0/);
  assert.match(license, /Copyright 2026 PharmaSoins \/ brxtrac and contributors/);
  assert.match(license, /Third-party documents,\s+excerpts and other content retain their own terms/);
  assert.doesNotMatch(license, /MIT License/);
  assert.match(page, /licence Apache 2\.0/);
  assert.doesNotMatch(page, /MIT|Aucun dépôt public/);
  assert.match(page, /ne s’applique pas automatiquement aux documents et extraits de tiers/);
  assert.match(llms, /licence Apache 2\.0/);
  assert.doesNotMatch(llms, /licence MIT|Aucun dépôt public/);
  for (const text of [page, llms]) assert.doesNotMatch(text, /github\.com|gitlab\.com|href="\/LICENSE"/i);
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
  for (const name of ['INSPQ', 'A.P.E.S.', 'RUSHGQ', 'Santé Canada', 'PubMed']) assert.ok(page.includes(name), name);
  assert.match(page, /il n’émet pas de lignes directrices québécoises/);
  for (const html of [home, page]) {
    assert.doesNotMatch(html, /remboursement garanti|réclamation garantie|gains de temps mesurés/i);
    assert.doesNotMatch(html, /(?:^|[^\d])(?:19|221|672)\s+(?:entités|références|extraits)/i);
  }
  assert.match(page, /ne détecte pas les actes facturables/);
  assert.match(page, /absence de résultat ne prouve ni qu’un acte est permis ni qu’il est interdit/);
});

test('mission et parcours patient restent des visées, sans transmission', () => {
  assert.match(page, /bénéfice durable pour les patients/);
  assert.match(page, /sans promesse de résultat mesuré/);
  assert.match(page, /préparer une demande structurée pour la pharmacie de leur choix/);
  assert.match(page, /Aucune donnée réelle n’est utilisée sur ce site/);
  assert.match(page, /Relais chiffré pour les invitations/);
});

test('références externes présentées comme des références', () => {
  for (const url of [
    'https://www.opq.org/',
    'https://www.inesss.qc.ca/',
    'https://msss.gouv.qc.ca/professionnels/vaccination/protocole-d-immunisation-du-quebec-piq',
    'https://www.legisquebec.gouv.qc.ca/fr/document/lc/P-10',
    'https://www.ramq.gouv.qc.ca/fr/professionnels/pharmacien-pharmacienne/manuel-pharmaciens',
    'https://www.apesquebec.org/',
    'https://rushgq.org/',
    'https://pubmed.ncbi.nlm.nih.gov/',
  ]) assert.ok(page.includes(url), url);
  assert.doesNotMatch(page, /reclamacie|Réclamacie/i);
  assert.match(page, /Un lien accessible ne prouve ni une affiliation, ni une approbation/);
  assert.match(page, /historique; elles ne prouvent pas l’applicabilité actuelle/);
  assert.match(page, /ne sont pas tous vérifiés dans la base/);
});

test('avis de confidentialité : droits, cadres applicables et non-garanties', () => {
  for (const text of ['EFVP', 'Loi 25', 'LRSSS', 'PIPEDA', 'hors Québec']) assert.ok(page.includes(text), text);
  // Rights wording is conditional and explicitly not legal advice; no invented deadline is claimed.
  assert.match(page, /ne constituent pas un avis juridique/);
  assert.match(page, /durée de conservation n’est pas encore fixée/);
  assert.doesNotMatch(page, /réponse dans les 30 jours/);
  assert.match(page, /ne se déclare pas conforme à la Loi 25 ou à la LRSSS/);
  assert.match(page, /ni hébergé au Québec, ni chiffré de bout en bout/);
  assert.match(page, /TLS\) et le chiffrement au repos ne sont pas du chiffrement de bout en bout/);
  assert.doesNotMatch(page, /certification (?:Loi 25|LRSSS|HIPAA|RGPD)|chiffrement de bout en bout garanti|garantie de non-entraînement/i);
});

test('les pages publiques expliquent les sigles et identifient les détails techniques', () => {
  assert.match(agent, />Pour les équipes techniques<\/h2>/);
  assert.doesNotMatch(professional, /Pour les équipes techniques|État documentaire de la base/);
  assert.match(page, />Des sources vérifiées avant de partager<\/h2>/);
  for (const html of [page, professional]) assert.ok(html.includes('Ordre des pharmaciens du Québec (OPQ)'));
  assert.ok(page.includes('Loi sur les renseignements de santé et de services sociaux (LRSSS)'));
  assert.ok(page.includes('évaluation des facteurs relatifs à la vie privée (EFVP)'));
  assert.ok(agent.includes('Model Context Protocol (MCP)'));
});

test('page sans script inline, formulaire ni ressource tierce', () => {
  const scripts = [...page.matchAll(/<script\b[^>]*>/g)].map((match) => match[0]);
  assert.deepEqual(scripts, ['<script src="/theme.js?v=20261130-s5a-r4">']);
  assert.doesNotMatch(page, /<script(?![^>]*\bsrc=)/i);
  assert.doesNotMatch(page, /fetch\(|XMLHttpRequest|sendBeacon|analytics/i);
  assert.doesNotMatch(page, /<link[^>]+rel="stylesheet"[^>]+href="(?:https?:)?\/\//i);
  assert.doesNotMatch(page, /<form|<input|<textarea|<select(?! id="theme-select")/i);
  assert.doesNotMatch(page, /patient-demo\.html|\.zip|releases/i);
  assert.doesNotMatch(page, /@import|fonts\.googleapis|cdn\./i);
  assert.match(page, /<link rel="stylesheet" href="\/styles\.css\?v=20261130-s5a-r4">/);
  assert.match(styles, /\.comment \.comment-intro/);
});
