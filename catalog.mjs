import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dkgRequest, GRAPH_ID } from "./scripts/dkg.mjs";
import { assertPublicIds, INTAKE_PHI } from "./scripts/curate.mjs";
import { decodeBinding, variantsOf } from "./evidence.mjs";
import {
  MAX_METADATA_ROWS,
  MAX_METADATA_ROW_BYTES,
  SWM_ONLY_VIEW,
  queryProductMetadataSwm,
  validateProductMetadataRecord,
} from "./scripts/product-metadata-contract.mjs";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const ONTO = "https://aipharmagent.org/onto#";
const DC = "http://purl.org/dc/elements/1.1/";
const PROV = "https://www.w3.org/ns/prov#";
const PHARM = "https://aipharmagent.com/ontology#";

export const CATALOG_USE_TIME_WARNING =
  "Scraper-extracted or automatically cataloged SWM metadata; not human verified. Verify the official source document and pharmacist applicability at use time.";

export const CATALOG_TYPES = Object.freeze({
  Publication: `${ONTO}Publication`,
  PracticeGuide: `${ONTO}PracticeGuide`,
  PharmacistPracticeStandard: `${ONTO}PharmacistPracticeStandard`,
  PolicySubmission: `${ONTO}PolicySubmission`,
  Presentation: `${ONTO}Presentation`,
  Guideline: `${ONTO}Guideline`,
  ClinicalGuideline: `${ONTO}ClinicalGuideline`,
  ConsolidatedStatute: `${ONTO}ConsolidatedStatute`,
  AnnualStatute: `${ONTO}AnnualStatute`,
  LegislativeBill: `${ONTO}LegislativeBill`,
  KnowledgeProduct: `${ONTO}KnowledgeProduct`,
  SafetyAlert: `${ONTO}SafetyAlert`,
  VaccinationUpdate: `${ONTO}VaccinationUpdate`,
  LegalReference: `${ONTO}LegalReference`,
  ResearchCitation: `${ONTO}ResearchCitation`,
});

const ONTO_TITLE_TYPES = [
  "Publication",
  "PracticeGuide",
  "PharmacistPracticeStandard",
  "PolicySubmission",
  "Presentation",
  "Guideline",
  "KnowledgeProduct",
  "SafetyAlert",
  "VaccinationUpdate",
  "LegalReference",
  "ResearchCitation",
];

const DC_TITLE_TYPES = [
  "ConsolidatedStatute",
  "AnnualStatute",
  "LegislativeBill",
  "ClinicalGuideline",
];

const ALLOWED_SOURCES = new Set([
  "inesss",
  "opq",
  "rushgq",
  "piq",
  "legal",
  "healthcanada",
  "apes",
  "pubmed",
]);

const DOC_IRI = /^https:\/\/aipharmagent\.(?:org|com\/ka)\/[^\s<>"{}|^`\\\u0000-\u001f\u007f]+$/u;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/u;

function cleanText(value, name, min, max) {
  if (typeof value !== "string" || CONTROL_CHARS.test(value)) throw new Error(`Invalid ${name}`);
  if (INTAKE_PHI.test(value)) throw new Error(`Patient-identifying information is not accepted in ${name}`);
  const clean = value.trim();
  if (clean.length < min || clean.length > max) throw new Error(`Invalid ${name}: expected ${min}..${max} characters`);
  return clean;
}

function safeField(raw, max = 4000) {
  const val = decodeBinding(raw);
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > max) return undefined;
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(trimmed)) return undefined;
  if (INTAKE_PHI.test(trimmed)) return undefined;
  return trimmed;
}

function boundTextClause(requiredFields, optionalFields, variants) {
  const perVariant = variants.map((variant) => {
    const literal = JSON.stringify(variant);
    const req = requiredFields.map((f) => `CONTAINS(LCASE(STR(${f})), ${literal})`);
    const opt = optionalFields.map((f) => `(BOUND(${f}) && CONTAINS(LCASE(STR(${f})), ${literal}))`);
    return `(${[...req, ...opt].join(" || ")})`;
  });
  return perVariant.join(" || ");
}

function inferSource(id, explicitSource, sourceSite) {
  if (explicitSource && ALLOWED_SOURCES.has(explicitSource.toLowerCase())) {
    return explicitSource.toLowerCase();
  }
  const match = /^https:\/\/aipharmagent\.org\/([a-z0-9-]+)\//i.exec(id || "");
  if (match) {
    const seg = match[1].toLowerCase();
    if (ALLOWED_SOURCES.has(seg)) return seg;
    if (seg === "doc") {
      if (/\/doc\/(?:p10|pl67|legis)-/i.test(id)) return "legal";
      if (/\/doc\/inesss-/i.test(id)) return "inesss";
    }
  }
  if (typeof sourceSite === "string") {
    if (sourceSite.includes("legisquebec") || sourceSite.includes("assnat")) return "legal";
    if (sourceSite.includes("inesss") || sourceSite.includes("cdm.gouv")) return "inesss";
    if (sourceSite.includes("opq.org")) return "opq";
    if (sourceSite.includes("canada.ca")) return "healthcanada";
  }
  if (typeof id === "string" && id.includes("/ka/dpd-product/")) return "healthcanada";
  return undefined;
}

async function runSwmQuery(sparql, request, rowCap = 400) {
  const payload = await request(
    "POST",
    "/api/query",
    { sparql, contextGraphId: GRAPH_ID, view: SWM_ONLY_VIEW },
    { timeoutMs: 20000 },
  );
  const rows = payload?.result?.bindings ?? payload?.results?.bindings ?? payload?.result?.results?.bindings;
  if (!Array.isArray(rows)) throw new Error("Invalid catalog query response");
  if (rows.length > rowCap) throw new Error("Catalog query exceeded result limit");
  return rows;
}

function unwrapBindingRequest(request) {
  return async (method, route, body, opts) => {
    const payload = await request(method, route, body, opts);
    const rows = payload?.result?.bindings ?? payload?.results?.bindings ?? payload?.result?.results?.bindings;
    if (!Array.isArray(rows)) return payload;
    const normalized = rows.map((row) => {
      if (!row || typeof row !== "object") return row;
      const out = { ...row };
      if (typeof out.id === "string") out.id = { type: "uri", value: out.id };
      if (typeof out.recordJson === "string") {
        const decoded = decodeBinding(out.recordJson);
        out.recordJson = { type: "literal", value: decoded ?? out.recordJson };
      }
      return out;
    });
    if (payload.result?.bindings) return { ...payload, result: { ...payload.result, bindings: normalized } };
    if (payload.results?.bindings) return { ...payload, results: { ...payload.results, bindings: normalized } };
    return { ...payload, result: { ...payload.result, results: { bindings: normalized } } };
  };
}

function shortType(iri) {
  if (typeof iri !== "string") return undefined;
  return iri.split(/[#/]/).pop();
}

const stripAccents = (s) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "");
function scoreCatalogItem(item, variants) {
  const title = (item.title || "").toLowerCase();
  const titleNorm = stripAccents(title);
  const rest = [...(item.themes || []), item.documentType, item.summary, item.versionNote, item.url]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const restNorm = stripAccents(rest);
  let best = 0;
  for (const [idx, v] of variants.entries()) {
    const vNorm = stripAccents(v);
    const bonus = idx === 0 ? 1 : 0;
    if (title.includes(v) || titleNorm.includes(vNorm)) best = Math.max(best, 4 + bonus);
    else if (rest.includes(v) || restNorm.includes(vNorm)) best = Math.max(best, 2 + bonus);
  }
  if (best > 0 && item.type !== "KnowledgeProduct") best += 0.5;
  return best;
}

async function hydrateKnowledgeProducts(items, request) {
  const need = items.filter((item) => item.id.startsWith("https://aipharmagent.org/") && item.type !== "KnowledgeProduct");
  if (!need.length) return items;
  const iris = need.map((item) => `<${item.id}>`).join(" ");
  const qForward = `PREFIX onto: <${ONTO}>
SELECT DISTINCT ?doc ?kp ?kpTitle ?kpKind ?kpUrl WHERE {
  VALUES ?doc { ${iris} }
  ?doc onto:hasKnowledgeProduct ?kp .
  OPTIONAL { ?kp onto:title ?kpTitle }
  OPTIONAL { ?kp onto:kind ?kpKind }
  OPTIONAL { ?kp onto:url ?kpUrl }
}
LIMIT 120`;
  const qReverse = `PREFIX onto: <${ONTO}>
SELECT DISTINCT ?doc ?kp ?kpTitle ?kpKind ?kpUrl WHERE {
  VALUES ?doc { ${iris} }
  ?kp onto:belongsTo ?doc .
  OPTIONAL { ?kp onto:title ?kpTitle }
  OPTIONAL { ?kp onto:kind ?kpKind }
  OPTIONAL { ?kp onto:url ?kpUrl }
}
LIMIT 120`;
  const [rowsA, rowsB] = await Promise.all([
    runSwmQuery(qForward, request, 120),
    runSwmQuery(qReverse, request, 120),
  ]);
  const map = new Map();
  for (const row of [...rowsA, ...rowsB]) {
    const doc = safeField(row?.doc, 2000);
    const kpId = safeField(row?.kp, 2000);
    const kpUrl = safeField(row?.kpUrl, 2000);
    if (!doc || !kpUrl) continue;
    try { assertPublicIds({ sourceDocument: kpUrl }, "knowledgeProduct"); } catch { continue; }
    const list = map.get(doc) || [];
    if (!list.some((entry) => entry.url === kpUrl)) {
      list.push({
        ...(kpId ? { id: kpId } : {}),
        ...(safeField(row?.kpTitle, 400) ? { title: safeField(row.kpTitle, 400) } : {}),
        ...(safeField(row?.kpKind, 40) ? { kind: safeField(row.kpKind, 40) } : {}),
        url: kpUrl,
      });
    }
    map.set(doc, list);
  }
  return items.map((item) => {
    const products = map.get(item.id) || [];
    const primaryUrl = item.url || products[0]?.url;
    return {
      ...item,
      ...(primaryUrl ? { url: primaryUrl } : {}),
      ...(products.length ? { knowledgeProducts: products } : {}),
    };
  });
}

/** Searches published SWM Quebec pharmacy catalog documents, guides, standards, legislation, and alerts. */
export async function searchCatalog({ term, source, type, limit = 10 } = {}, request = dkgRequest) {
  term = cleanText(term, "term", 2, 120);
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
    throw new Error("Invalid limit: expected integer 1..20");
  }
  if (source !== undefined && !ALLOWED_SOURCES.has(source)) {
    throw new Error(`Invalid source: expected one of ${[...ALLOWED_SOURCES].join(", ")}`);
  }
  if (type !== undefined && !Object.hasOwn(CATALOG_TYPES, type)) {
    throw new Error(`Invalid type: expected one of ${Object.keys(CATALOG_TYPES).join(", ")}`);
  }

  const variants = variantsOf(term);
  const rowCap = Math.min(limit * (source ? 10 : 6), 180);
  const selectedOnto = type ? (ONTO_TITLE_TYPES.includes(type) ? [type] : []) : ONTO_TITLE_TYPES;
  const selectedDc = type ? (DC_TITLE_TYPES.includes(type) ? [type] : []) : DC_TITLE_TYPES;

  const queries = [];
  if (selectedOnto.length) {
    const values = selectedOnto.map((t) => `onto:${t}`).join(" ");
    const textFilter = boundTextClause(["?title"], ["?theme", "?summary", "?documentType", "?url"], variants);
    const domainHint = source ? ({ inesss: "inesss", opq: "opq.org", rushgq: "sqgeriatrie", piq: "msss.gouv.qc.ca", legal: "legisquebec", healthcanada: "canada.ca", apes: "apesquebec", pubmed: "ncbi.nlm.nih.gov" }[source] || source) : "";
    const srcClause = source
      ? ` && ((BOUND(?source) && LCASE(STR(?source)) = ${JSON.stringify(source)}) || CONTAINS(LCASE(STR(?id)), ${JSON.stringify(`/${source}/`)}) || (BOUND(?url) && CONTAINS(LCASE(STR(?url)), ${JSON.stringify(domainHint)})) || (BOUND(?sourceUrl) && CONTAINS(LCASE(STR(?sourceUrl)), ${JSON.stringify(domainHint)})))`
      : "";
    const filter = `(${textFilter})${srcClause}`;
    queries.push(
      runSwmQuery(
        `PREFIX onto: <${ONTO}>
SELECT DISTINCT ?id ?type ?title ?url ?sourceUrl ?theme ?documentType ?publishedAt ?source ?summary WHERE {
  ?id a ?type ; onto:title ?title .
  VALUES ?type { ${values} }
  OPTIONAL { ?id onto:url ?url }
  OPTIONAL { ?id onto:sourceUrl ?sourceUrl }
  OPTIONAL { ?id onto:theme ?theme }
  OPTIONAL { ?id onto:documentType ?documentType }
  OPTIONAL { ?id onto:publishedAt ?publishedAt }
  OPTIONAL { ?id onto:source ?source }
  OPTIONAL { ?id onto:summaryParagraph ?summary }
  FILTER(${filter})
}
ORDER BY ?id
LIMIT ${rowCap}`,
        request,
        rowCap,
      ),
    );
  }
  if (selectedDc.length) {
    const values = selectedDc.map((t) => `onto:${t}`).join(" ");
    const filter = boundTextClause(["?title"], ["?versionNote", "?sourceSite"], variants);
    queries.push(
      runSwmQuery(
        `PREFIX onto: <${ONTO}>
PREFIX dc: <${DC}>
SELECT DISTINCT ?id ?type ?title ?issued ?versionNote ?sourceSite ?sourceUrl WHERE {
  ?id a ?type ; dc:title ?title .
  VALUES ?type { ${values} }
  OPTIONAL { ?id onto:issued ?issued }
  OPTIONAL { ?id onto:versionNote ?versionNote }
  OPTIONAL { ?id onto:sourceSite ?sourceSite }
  OPTIONAL { ?id onto:sourceUrl ?sourceUrl }
  FILTER(${filter})
}
ORDER BY ?id
LIMIT ${Math.min(rowCap, 40)}`,
        request,
        Math.min(rowCap, 40),
      ),
    );
  }

  const batches = await Promise.all(queries);
  const byId = new Map();
  for (const row of batches.flat()) {
    const id = safeField(row?.id, 2000);
    const typeIri = safeField(row?.type, 200);
    const title = safeField(row?.title, 600);
    if (!id || !DOC_IRI.test(id) || !title) continue;
    const typeName = shortType(typeIri);
    if (!typeName || !Object.hasOwn(CATALOG_TYPES, typeName)) continue;

    const url = safeField(row?.url, 2000) || safeField(row?.sourceUrl, 2000);
    if (url) {
      try { assertPublicIds({ sourceDocument: url }, "catalog"); } catch { continue; }
    }
    const sourceSite = safeField(row?.sourceSite, 300);
    const inferredSource = inferSource(id, safeField(row?.source, 80), sourceSite);
    if (source && inferredSource !== source) continue;

    const existing = byId.get(id);
    const theme = safeField(row?.theme, 200);
    const summary = safeField(row?.summary, 2000) || safeField(row?.versionNote, 2000);
    const publishedAt = safeField(row?.publishedAt, 100) || safeField(row?.issued, 100);
    const documentType = safeField(row?.documentType, 200);

    if (existing) {
      if (existing.title === "Télécharger" && title && title !== "Télécharger") existing.title = title;
      if (theme && !existing.themes.includes(theme) && existing.themes.length < 6) existing.themes.push(theme);
      if (summary && !existing.summary) existing.summary = summary;
      if (url && !existing.url) existing.url = url;
      if (publishedAt && !existing.publishedAt) existing.publishedAt = publishedAt;
      continue;
    }

    byId.set(id, {
      id,
      type: typeName,
      title,
      ...(inferredSource ? { source: inferredSource } : {}),
      ...(url ? { url } : {}),
      ...(sourceSite ? { sourceSite } : {}),
      ...(documentType ? { documentType } : {}),
      ...(publishedAt ? { publishedAt } : {}),
      themes: theme ? [theme] : [],
      ...(summary ? { summary } : {}),
      reviewStatus: "scraper-extracted",
      needsHumanReview: true,
      publicationStatus: "scraper-extracted; not human verified",
      humanVerification: "not-human-verified",
      useTimeWarning: CATALOG_USE_TIME_WARNING,
    });
  }

  const ranked = [...byId.values()]
    .map((item) => ({ ...item, _score: scoreCatalogItem(item, variants) }))
    .filter((item) => item._score > 0)
    .sort((a, b) => b._score - a._score || a.id.localeCompare(b.id))
    .slice(0, limit)
    .map(({ _score, ...item }) => item);

  if (!ranked.length) return [];
  return hydrateKnowledgeProducts(ranked, request);
}

/** Retrieves full SWM metadata, linked PDFs/files, and derived claim IDs for one document URI. */
export async function getDocument({ id } = {}, request = dkgRequest) {
  id = cleanText(id, "id", 10, 2000);
  if (!DOC_IRI.test(id)) throw new Error("Invalid document id");

  const rows = await runSwmQuery(
    `SELECT ?p ?o WHERE { <${id}> ?p ?o } LIMIT 150`,
    request,
    150,
  );
  if (!rows.length) return null;

  const doc = {
    id,
    types: [],
    themes: [],
    summaryParagraphs: [],
    knowledgeProducts: [],
    derivedClaims: [],
    reviewStatus: "scraper-extracted",
    needsHumanReview: true,
    publicationStatus: "scraper-extracted; not human verified",
    humanVerification: "not-human-verified",
    useTimeWarning: CATALOG_USE_TIME_WARNING,
  };

  for (const row of rows) {
    const p = safeField(row?.p, 500);
    const o = safeField(row?.o, 4000);
    if (!p || !o) continue;
    const key = shortType(p);
    if (p === "http://www.w3.org/1999/02/22-rdf-syntax-ns#type") {
      const t = shortType(o);
      if (t && !doc.types.includes(t)) doc.types.push(t);
    } else if (key === "title") {
      if (!doc.title || (doc.title === "Télécharger" && o !== "Télécharger")) doc.title = o;
    } else if (key === "url" || key === "sourceUrl" || key === "presentationUrl") {
      try {
        assertPublicIds({ sourceDocument: o }, "documentUrl");
        if (!doc.url || key === "url") doc.url = o;
      } catch { /* ignore unsafe urls */ }
    } else if (key === "theme") {
      if (!doc.themes.includes(o) && doc.themes.length < 12) doc.themes.push(o);
    } else if (key === "summaryParagraph" || key === "versionNote") {
      if (!doc.summaryParagraphs.includes(o) && doc.summaryParagraphs.length < 20) doc.summaryParagraphs.push(o);
    } else if (key === "publishedAt" || key === "issued") {
      doc.publishedAt ||= o;
    } else if (key === "observedAt") {
      doc.observedAt ||= o;
    } else if (key === "documentType" || key === "collection" || key === "language" || key === "source" || key === "sourceSite" || key === "license" || key === "uncertainty" || key === "reviewStatus") {
      doc[key] ||= o;
    }
  }

  doc.source = inferSource(id, doc.source, doc.sourceSite);
  if (!doc.title && !doc.types.length) return null;

  const [hydrated] = await hydrateKnowledgeProducts([{ id, type: doc.types[0] || "Publication", url: doc.url }], request);
  if (hydrated?.knowledgeProducts) doc.knowledgeProducts = hydrated.knowledgeProducts;
  if (!doc.url && hydrated?.url) doc.url = hydrated.url;

  const claimRows = await runSwmQuery(
    `PREFIX prov: <${PROV}>
SELECT DISTINCT ?claim WHERE {
  ?claim prov:wasDerivedFrom <${id}> .
} LIMIT 25`,
    request,
    25,
  );
  for (const row of claimRows) {
    const cid = safeField(row?.claim, 2000);
    if (cid && !doc.derivedClaims.includes(cid)) doc.derivedClaims.push(cid);
  }
  return doc;
}

async function optionalJson(file, maxBytes = 1024 * 1024) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch { return null; }
}

/** Summarizes SWM entity counts, pharmacy themes, clinical topics, and active topic scraper states. */
export async function listTopics(request = dkgRequest, { root = ROOT } = {}) {
  const [typeRows, themeRows, topicRows, coverage, scraperState] = await Promise.all([
    runSwmQuery(
      `SELECT ?type (COUNT(DISTINCT ?s) AS ?count) WHERE { ?s a ?type . } GROUP BY ?type ORDER BY DESC(?count) LIMIT 50`,
      request,
      50,
    ),
    runSwmQuery(
      `PREFIX onto: <${ONTO}>
SELECT ?theme (COUNT(DISTINCT ?s) AS ?count) WHERE { ?s onto:theme ?theme . } GROUP BY ?theme ORDER BY DESC(?count) LIMIT 30`,
      request,
      30,
    ),
    runSwmQuery(
      `PREFIX pharm: <${PHARM}>
SELECT ?topic (COUNT(DISTINCT ?s) AS ?count) WHERE { ?s pharm:topic ?topic . } GROUP BY ?topic ORDER BY DESC(?count) LIMIT 30`,
      request,
      30,
    ),
    optionalJson(path.join(root, "coverage.json")),
    optionalJson(path.join(root, "data/collector/topic-scrapers-state.json")),
  ]);

  const entityCounts = {};
  for (const row of typeRows) {
    const name = shortType(safeField(row?.type, 200));
    const cnt = Number(decodeBinding(row?.count));
    if (name && Number.isFinite(cnt)) entityCounts[name] = cnt;
  }

  const themes = themeRows
    .map((row) => ({ theme: safeField(row?.theme, 200), count: Number(decodeBinding(row?.count)) }))
    .filter((item) => item.theme && Number.isFinite(item.count));

  const clinicalTopics = topicRows
    .map((row) => ({ topic: safeField(row?.topic, 200), count: Number(decodeBinding(row?.count)) }))
    .filter((item) => item.topic && Number.isFinite(item.count));

  const coverageTopics = Array.isArray(coverage?.topics)
    ? coverage.topics.map((t) => ({ id: t.id, label: t.label, requirementCount: Array.isArray(t.requirements) ? t.requirements.length : 0 }))
    : [];

  const topicScrapers = scraperState?.topics && typeof scraperState.topics === "object"
    ? {
        updatedAt: scraperState.updatedAt || null,
        topics: Object.fromEntries(
          Object.entries(scraperState.topics).map(([k, v]) => [
            k,
            {
              status: typeof v?.status === "string" ? v.status : "unknown",
              lastRunAt: typeof v?.lastRunAt === "string" ? v.lastRunAt : null,
              lastSuccessAt: typeof v?.lastSuccessAt === "string" ? v.lastSuccessAt : null,
              publishedCount: Number.isSafeInteger(v?.publishedCount) ? v.publishedCount : 0,
              note: typeof v?.note === "string" ? v.note.slice(0, 200) : undefined,
            },
          ]),
        ),
      }
    : null;

  return {
    contextGraphId: GRAPH_ID,
    view: SWM_ONLY_VIEW,
    entityCounts,
    themes,
    clinicalTopics,
    coverageTopics,
    topicScrapers,
    warning: CATALOG_USE_TIME_WARNING,
  };
}

/** Searches OGL-Canada v2.0 Health Canada Drug Product Database (DPD) ProductMetadata in SWM only. */
export async function searchProducts({ din, drugCode, term, limit = 10 } = {}, request = dkgRequest) {
  if (din !== undefined && INTAKE_PHI.test(String(din))) {
    throw new Error("Patient-identifying information is not accepted in query");
  }
  if (drugCode !== undefined && INTAKE_PHI.test(String(drugCode))) {
    throw new Error("Patient-identifying information is not accepted in query");
  }
  if (term !== undefined) term = cleanText(term, "term", 2, 120);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_METADATA_ROWS) {
    throw new Error(`Invalid limit: expected integer 1..${MAX_METADATA_ROWS}`);
  }
  if (din === undefined && drugCode === undefined && term === undefined) {
    throw new Error("Provide at least one of din, drugCode, or term");
  }

  const normalizedRequest = unwrapBindingRequest(request);
  if (term === undefined) {
    return queryProductMetadataSwm({ din, drugCode, request: normalizedRequest });
  }

  if (din !== undefined && (typeof din !== "string" || !/^\d{8}$/.test(din))) {
    throw new Error("din must be an 8-digit string");
  }
  if (drugCode !== undefined) {
    const codeStr = typeof drugCode === "number" ? (Number.isSafeInteger(drugCode) ? String(drugCode) : "") : String(drugCode).trim();
    if (!/^[1-9]\d{0,8}$/.test(codeStr)) throw new Error("drugCode must be a positive integer (1..999999999)");
  }

  const variants = variantsOf(term);
  const filter = boundTextClause(["?recordJson"], ["?ingredients"], variants);
  const dinPattern = din ? `?id pharm:din ${JSON.stringify(din)} .` : "";
  const codePattern = drugCode !== undefined ? `FILTER(?id = <https://aipharmagent.com/ka/dpd-product/${Number(drugCode)}>)` : "";
  const sparql = `PREFIX pharm: <${PHARM}>
SELECT DISTINCT ?id ?recordJson ?ingredients WHERE {
  ?id a pharm:ProductMetadata ; pharm:recordJson ?recordJson .
  ${dinPattern}
  ${codePattern}
  OPTIONAL { ?id pharm:activeIngredientsText ?ingredients }
  FILTER(${filter})
}
ORDER BY ?id
LIMIT ${limit}`;

  const rows = await runSwmQuery(sparql, normalizedRequest, limit);
  const items = [];
  const seen = new Set();
  for (const row of rows) {
    const rowId = typeof row?.id === "string" ? row.id : row?.id?.value;
    const rawJson = typeof row?.recordJson === "string" ? row.recordJson : row?.recordJson?.value;
    if (!rowId || seen.has(rowId) || typeof rawJson !== "string" || !rawJson.trim()) continue;
    if (Buffer.byteLength(rawJson, "utf8") > MAX_METADATA_ROW_BYTES) {
      throw new Error("ProductMetadata row exceeds size bound");
    }
    let parsed;
    try { parsed = JSON.parse(rawJson); } catch { throw new Error("ProductMetadata row contains invalid JSON"); }
    const validated = validateProductMetadataRecord(parsed);
    if (rowId !== validated["@id"]) throw new Error("ProductMetadata row id mismatch");
    if (din !== undefined && validated.din !== din) continue;
    if (drugCode !== undefined && validated.drugCode !== Number(drugCode)) continue;
    const ingredients = safeField(row?.ingredients, 1000);
    seen.add(rowId);
    items.push({
      ...validated,
      ...(ingredients ? { activeIngredientsText: ingredients } : {}),
    });
  }

  return {
    contextGraphId: GRAPH_ID,
    view: SWM_ONLY_VIEW,
    wmFallback: false,
    count: items.length,
    items,
  };
}
