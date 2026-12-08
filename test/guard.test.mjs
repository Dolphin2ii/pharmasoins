import test from "node:test";
import assert from "node:assert/strict";
import { assertReadSparql } from "../query-guard.mjs";

test("allows one pharmacy triple with a small limit", () => {
  const q = 'SELECT ?o WHERE { <https://aipharmagent.com/ka/hta/doc> <https://aipharmagent.com/ontology#sourceQuote> ?o } LIMIT 5';
  assert.equal(assertReadSparql(q), q);
});

test("rejects another graph, joins, and missing limit", () => {
  assert.throws(() => assertReadSparql("SELECT ?s ?p ?o WHERE { ?s ?p ?o } LIMIT 5"));
  assert.throws(() => assertReadSparql('SELECT ?o WHERE { <https://aipharmagent.com/ka/hta/doc> <https://aipharmagent.com/ontology#sourceQuote> ?o }'));
  assert.throws(() => assertReadSparql('SELECT ?o WHERE { <https://example.org/a> <https://aipharmagent.com/ontology#name> ?o } LIMIT 5'));
});

test('reference query literals cannot carry known patient identifiers', () => {
  assert.throws(() => assertReadSparql('SELECT ?s WHERE { ?s <https://aipharmagent.com/ontology#claim> "NAM: ABCD12345678" } LIMIT 1'), /Patient-identifying/);
});

test('allows read-only inspection of the legacy SWM schema and urn:pharmagent subjects', () => {
  const legacy = 'SELECT ?o WHERE { <https://aipharmagent.org/claim/pl67-2024-c31-presentation/c08> <https://aipharmagent.org/onto#statement> ?o } LIMIT 25';
  assert.equal(assertReadSparql(legacy), legacy);
  assert.ok(assertReadSparql('ASK { <https://aipharmagent.org/doc/p10-consolide-2026-10-15> <http://purl.org/dc/elements/1.1/title> ?o }').startsWith('ASK'));
  assert.ok(assertReadSparql('SELECT ?doc WHERE { ?claim <https://www.w3.org/ns/prov#wasDerivedFrom> ?doc } LIMIT 3'));
  assert.ok(assertReadSparql('SELECT ?o WHERE { <urn:pharmagent:ains-risque-gi-eleve> <https://aipharmagent.com/ontology#claim> ?o } LIMIT 20'));
  assert.ok(assertReadSparql('SELECT ?o WHERE { <https://aipharmagent.org/claim/pl67-2024-c31-sanctionne/c13> <https://aipharmagent.org/onto#appliesTo> ?o } LIMIT 25'));
});

test('the extended allowlist still refuses writes, extra patterns, other graphs and oversized limits', () => {
  const subject = '<https://aipharmagent.org/claim/pl67-2024-c31-presentation/c08>';
  for (const sparql of [
    `SELECT ?o WHERE { ${subject} <https://aipharmagent.org/onto#statement> ?o } LIMIT 26`,
    `SELECT ?o WHERE { ${subject} <https://aipharmagent.org/onto#statement> ?o . ?s ?p ?o } LIMIT 5`,
    `SELECT ?o WHERE { GRAPH <https://aipharmagent.org/onto> { ${subject} <https://aipharmagent.org/onto#statement> ?o } } LIMIT 5`,
    `INSERT DATA { ${subject} <https://aipharmagent.org/onto#statement> "x" }`,
    'SELECT ?o WHERE { <https://example.org/claim/1> <https://aipharmagent.org/onto#statement> ?o } LIMIT 5',
    'SELECT ?o WHERE { <https://aipharmagent.org/claim/x/c1> <https://example.org/p> ?o } LIMIT 5',
  ]) assert.throws(() => assertReadSparql(sparql), /pharmacy triple|LIMIT/i);
  assert.throws(() => assertReadSparql('SELECT ?o WHERE { <https://aipharmagent.org/claim/c1> <https://aipharmagent.org/onto#statement> "Patient: Jean Tremblay" } LIMIT 1'), /Patient-identifying/);
});

test('allows pharmasoins.ca protocol IRIs and dcterms predicates while still refusing PHI literals', () => {
  const protoQ = 'SELECT ?title WHERE { <https://pharmasoins.ca/ka/protocol/pl67-pharyngite-streptocoque> <http://purl.org/dc/terms/title> ?title } LIMIT 10';
  assert.equal(assertReadSparql(protoQ), protoQ);
  assert.ok(assertReadSparql('ASK { <https://pharmasoins.ca/ka/protocol/pl67-pharyngite-streptocoque> <https://pharmasoins.ca/ontology#framework> "PL67" }').startsWith('ASK'));
  assert.ok(assertReadSparql('SELECT ?d WHERE { <https://pharmasoins.ca/ka/catalog/inesss> <http://purl.org/dc/terms/description> ?d } LIMIT 5'));
  assert.ok(assertReadSparql('SELECT ?id WHERE { <https://pharmasoins.ca/ka/catalog/inesss> <http://purl.org/dc/terms/identifier> ?id } LIMIT 5'));
  assert.ok(assertReadSparql('SELECT ?src WHERE { <https://pharmasoins.ca/ka/dpd/12345> <http://www.w3.org/ns/prov#hadPrimarySource> ?src } LIMIT 5'));
  assert.ok(assertReadSparql('SELECT ?dt WHERE { <https://pharmasoins.ca/ka/protocol/pl67-pharyngite-streptocoque> <http://purl.org/dc/terms/date> ?dt } LIMIT 5'));
  assert.throws(
    () => assertReadSparql('SELECT ?o WHERE { <https://pharmasoins.ca/ka/protocol/pl67-pharyngite-streptocoque> <http://purl.org/dc/terms/title> "NAM: ABCD12345678" } LIMIT 1'),
    /Patient-identifying/,
  );
});
