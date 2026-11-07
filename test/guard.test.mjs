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
