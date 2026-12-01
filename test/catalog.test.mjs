import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { searchCatalog, getDocument, listTopics, searchProducts } from "../catalog.mjs";
import { normalizeDpdProduct } from "../scripts/health-canada-dpd.mjs";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");

test("searchCatalog queries SWM only, rejects PHI, hydrates KnowledgeProduct URLs, and recovers French accents", async () => {
  let calls = 0;
  await assert.rejects(
    searchCatalog({ term: "NAM: ABCD12345678" }, async () => { calls++; return {}; }),
    /Patient-identifying/,
  );
  assert.equal(calls, 0);

  const seenSparql = [];
  const rows = await searchCatalog({ term: "diabete", limit: 5 }, async (_method, route, body) => {
    assert.equal(route, "/api/query");
    assert.equal(body.contextGraphId, "aipharmagent");
    assert.equal(body.view, "shared-working-memory");
    seenSparql.push(body.sparql);
    if (body.sparql.includes("onto:hasKnowledgeProduct")) {
      return {
        result: {
          bindings: [{
            doc: "https://aipharmagent.org/inesss/publication-907",
            kp: "https://aipharmagent.org/inesss/product-907-pdf",
            kpTitle: JSON.stringify("Protocole diabète PDF"),
            kpKind: JSON.stringify("pdf"),
            kpUrl: "https://www.inesss.qc.ca/fileadmin/doc/INESSS/PMN/diabete.pdf",
          }],
        },
      };
    }
    if (body.sparql.includes("onto:belongsTo") || body.sparql.includes("dc:title")) {
      return { result: { bindings: [] } };
    }
    assert.match(body.sparql, /diabète/);
    return {
      result: {
        bindings: [
          {
            id: "https://aipharmagent.org/inesss/product-907-pdf",
            type: "https://aipharmagent.org/onto#KnowledgeProduct",
            title: JSON.stringify("Ordonnance diabète"),
            url: "https://www.inesss.qc.ca/fileadmin/doc/INESSS/PMN/diabete.pdf",
          },
          {
            id: "https://aipharmagent.org/inesss/publication-907",
            type: "https://aipharmagent.org/onto#Publication",
            title: JSON.stringify("Protocole diabète — ajustement de la médication"),
            theme: JSON.stringify("Diabète"),
            source: JSON.stringify("inesss"),
            publishedAt: JSON.stringify("2024-06-01"),
          },
        ],
      },
    };
  });

  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, "https://aipharmagent.org/inesss/publication-907");
  assert.equal(rows[0].url, "https://www.inesss.qc.ca/fileadmin/doc/INESSS/PMN/diabete.pdf");
  assert.equal(rows[0].knowledgeProducts.length, 1);
  assert.equal(rows[0].humanVerification, "not-human-verified");
  assert.equal(rows[0].needsHumanReview, true);
  assert.ok(seenSparql.every((s) => !/\bUNION\b/.test(s)), "must not combine UNION with solution modifiers");
});

test("getDocument retrieves metadata, knowledgeProducts, and derived claims while blocking PHI", async () => {
  await assert.rejects(getDocument({ id: "https://example.org/doc/1" }), /Invalid document id/);
  const missing = await getDocument({ id: "https://aipharmagent.org/inesss/publication-404" }, async () => ({ result: { bindings: [] } }));
  assert.equal(missing, null);

  const doc = await getDocument({ id: "https://aipharmagent.org/inesss/publication-928" }, async (_m, _r, { sparql }) => {
    if (sparql.includes("prov:wasDerivedFrom")) {
      return { result: { bindings: [{ claim: "https://aipharmagent.org/claim/928/c01" }] } };
    }
    if (sparql.includes("onto:hasKnowledgeProduct")) {
      return {
        result: {
          bindings: [{
            doc: "https://aipharmagent.org/inesss/publication-928",
            kp: "https://aipharmagent.org/inesss/product-928-pdf",
            kpTitle: JSON.stringify("PMN Infections urinaires"),
            kpKind: JSON.stringify("pdf"),
            kpUrl: "https://www.inesss.qc.ca/fileadmin/doc/INESSS/PMN/iu.pdf",
          }],
        },
      };
    }
    if (sparql.includes("onto:belongsTo")) return { result: { bindings: [] } };
    return {
      result: {
        bindings: [
          { p: "http://www.w3.org/1999/02/22-rdf-syntax-ns#type", o: "https://aipharmagent.org/onto#Publication" },
          { p: "https://aipharmagent.org/onto#title", o: JSON.stringify("Protocole médical national - Infections urinaires") },
          { p: "https://aipharmagent.org/onto#summaryParagraph", o: JSON.stringify("Patient: Jean Tremblay should be screened out") },
          { p: "https://aipharmagent.org/onto#summaryParagraph", o: JSON.stringify("Cystite aiguë non compliquée.") },
          { p: "https://aipharmagent.org/onto#publishedAt", o: JSON.stringify("2023-05-10") },
        ],
      },
    };
  });

  assert.equal(doc.title, "Protocole médical national - Infections urinaires");
  assert.deepEqual(doc.summaryParagraphs, ["Cystite aiguë non compliquée."]);
  assert.equal(doc.knowledgeProducts.length, 1);
  assert.deepEqual(doc.derivedClaims, ["https://aipharmagent.org/claim/928/c01"]);
});

test("listTopics aggregates SWM counts and sanitized topic scraper state", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "catalog-topics-"));
  try {
    await fs.mkdir(path.join(tmp, "data/collector"), { recursive: true });
    await fs.writeFile(path.join(tmp, "coverage.json"), JSON.stringify({
      version: 2,
      topics: [{ id: "legal-scope", label: "Champ d'exercice", requirements: [{ id: "r1" }] }],
    }));
    await fs.writeFile(path.join(tmp, "data/collector/topic-scrapers-state.json"), JSON.stringify({
      updatedAt: "2026-12-01T12:00:00.000Z",
      topics: {
        "healthcanada-dpd": { status: "ok", lastRunAt: "2026-12-01T12:00:00.000Z", lastSuccessAt: "2026-12-01T12:00:00.000Z", publishedCount: 10 },
      },
    }));

    const out = await listTopics(async (_m, _r, { sparql }) => {
      if (sparql.includes("GROUP BY ?type")) {
        return { result: { bindings: [{ type: "https://aipharmagent.org/onto#Publication", count: '"755"^^<http://www.w3.org/2001/XMLSchema#integer>' }] } };
      }
      if (sparql.includes("GROUP BY ?theme")) {
        return { result: { bindings: [{ theme: JSON.stringify("Usage optimal"), count: '"114"^^<http://www.w3.org/2001/XMLSchema#integer>' }] } };
      }
      return { result: { bindings: [{ topic: JSON.stringify("Anticoagulation"), count: '"4"^^<http://www.w3.org/2001/XMLSchema#integer>' }] } };
    }, { root: tmp });

    assert.equal(out.entityCounts.Publication, 755);
    assert.equal(out.themes[0].theme, "Usage optimal");
    assert.equal(out.coverageTopics.length, 1);
    assert.equal(out.topicScrapers.topics["healthcanada-dpd"].publishedCount, 10);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("searchProducts supports DIN, drugCode, and term queries with OGL-Canada validation and DKG literal unwrapping", async () => {
  const record = normalizeDpdProduct({
    drugCode: 54321,
    rawPayload: {
      drug_code: 54321,
      drug_identification_number: "02245678",
      brand_name: "APO-METFORMIN",
      class_name: "Human",
      company_name: "APOTEX INC.",
      last_update_date: "2026-10-01",
    },
    now: NOW,
  });

  await assert.rejects(searchProducts({ term: "NAM: ABCD12345678" }), /Patient-identifying/);
  await assert.rejects(searchProducts({}), /Provide at least one/);

  const dinRes = await searchProducts({ din: "02245678" }, async () => ({
    result: {
      bindings: [{
        id: record["@id"],
        recordJson: JSON.stringify(JSON.stringify(record)),
      }],
    },
  }));
  assert.equal(dinRes.count, 1);
  assert.equal(dinRes.items[0].din, "02245678");
  assert.equal(dinRes.items[0].licenceName, "Open Government Licence – Canada");

  const termRes = await searchProducts({ term: "metformine" }, async () => ({
    result: {
      bindings: [{
        id: record["@id"],
        recordJson: JSON.stringify(JSON.stringify(record)),
        ingredients: JSON.stringify("Chlorhydrate de metformine 500 MG"),
      }],
    },
  }));
  assert.equal(termRes.count, 1);
  assert.equal(termRes.items[0].brandName, "APO-METFORMIN");
  assert.match(termRes.items[0].activeIngredientsText, /metformine/i);
});

test("searchCatalog supports SafetyAlert and ResearchCitation SWM types with explicit scraper status", async () => {
  const rows = await searchCatalog({ term: "Senna", source: "healthcanada", type: "SafetyAlert", limit: 5 }, async (_m, _r, { sparql }) => {
    if (sparql.includes("onto:hasKnowledgeProduct") || sparql.includes("onto:belongsTo")) {
      return { result: { bindings: [] } };
    }
    assert.match(sparql, /onto:SafetyAlert/);
    return {
      result: {
        bindings: [{
          id: "https://aipharmagent.org/healthcanada/recall-senna-2026",
          type: "https://aipharmagent.org/onto#SafetyAlert",
          title: JSON.stringify("JAMP Senna: rappel de lot pour matières étrangères"),
          url: "https://recalls-rappels.canada.ca/fr/avis-rappel/jamp-senna",
          source: JSON.stringify("healthcanada"),
          publishedAt: JSON.stringify("2026-12-01"),
          summary: JSON.stringify("Rappel Santé Canada OGL-Canada v2.0"),
        }],
      },
    };
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, "SafetyAlert");
  assert.equal(rows[0].source, "healthcanada");
  assert.equal(rows[0].humanVerification, "not-human-verified");

  const citations = await searchCatalog({ term: "pharmacien", type: "ResearchCitation", limit: 5 }, async (_m, _r, { sparql }) => {
    if (sparql.includes("onto:hasKnowledgeProduct") || sparql.includes("onto:belongsTo")) {
      return { result: { bindings: [] } };
    }
    assert.match(sparql, /onto:ResearchCitation/);
    return {
      result: {
        bindings: [{
          id: "https://aipharmagent.org/pubmed/pmid-99999999",
          type: "https://aipharmagent.org/onto#ResearchCitation",
          title: JSON.stringify("Évaluation des actes du pharmacien communautaire au Québec"),
          url: "https://pubmed.ncbi.nlm.nih.gov/99999999/",
          source: JSON.stringify("pubmed"),
          publishedAt: JSON.stringify("2026-10-01"),
        }],
      },
    };
  });
  assert.equal(citations.length, 1);
  assert.equal(citations[0].type, "ResearchCitation");
  assert.equal(citations[0].source, "pubmed");
});

test("searchCatalog prefers non-generic title and filters by source in SPARQL", async () => {
  let seen = "";
  const rows = await searchCatalog({ term: "Guide", source: "opq", limit: 3 }, async (_m, _r, { sparql }) => {
    if (sparql.includes("onto:hasKnowledgeProduct") || sparql.includes("onto:belongsTo")) {
      return { result: { bindings: [] } };
    }
    if (sparql.includes("onto:PracticeGuide")) {
      seen = sparql;
      return {
        result: {
          bindings: [
            { id: "https://aipharmagent.org/opq/guide-1", type: "https://aipharmagent.org/onto#PracticeGuide", title: JSON.stringify("Télécharger"), url: "https://www.opq.org/Guide_delegation.pdf", source: JSON.stringify("opq") },
            { id: "https://aipharmagent.org/opq/guide-1", type: "https://aipharmagent.org/onto#PracticeGuide", title: JSON.stringify("Guide delegation VF"), url: "https://www.opq.org/Guide_delegation.pdf", source: JSON.stringify("opq") },
          ],
        },
      };
    }
    return { result: { bindings: [] } };
  });
  assert.ok(seen.includes('"/opq/"'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "Guide delegation VF");
});
