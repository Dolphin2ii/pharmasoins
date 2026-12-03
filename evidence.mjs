import { dkgRequest } from "./scripts/dkg.mjs";
import { assertPublicIds, INTAKE_PHI, validDate } from "./scripts/curate.mjs";
import { parseSourceEvidence } from "./scripts/source-evidence.mjs";

const NS = "https://aipharmagent.com/ontology#";
const TYPE = `${NS}ClinicalCandidate`;
const ID = /^https:\/\/aipharmagent\.com\/ka\/[^\s<>"{}|^`\\\u0000-\u001f\u007f]+$/u;
// Legacy scraper-extracted SWM claims (`https://aipharmagent.org/onto#ClinicalClaim`) and the small
// `urn:pharmagent:` AINS set share the graph but not the curated candidate contract. They are read
// only from SWM and never upgraded to reviewed or human-verified.
const LEGACY = "https://aipharmagent.org/onto#";
const LEGACY_TYPE = `${LEGACY}ClinicalClaim`;
const LEGACY_ID = /^https:\/\/aipharmagent\.org\/claim\/[^\s<>"{}|^`\\\u0000-\u001f\u007f]+$/u;
const URN_ID = /^urn:pharmagent:[a-z0-9][a-z0-9._~:-]{0,300}$/u;
const MAX = { id: 2000, type: 100, claim: 4000, topic: 120, sourceDocument: 2000, sourceQuote: 12000, reviewStatus: 32, needsHumanReview: 5, publicationStatus: 80, humanVerification: 40, jurisdiction: 200, uncertainty: 4000, legalStatus: 200, effectiveDate: 100, endDate: 100, pageNumber: 20, sourceHash: 64, sourceDraft: 95, proposalHash: 64, curatorProposal: 99, promptVersion: 64, sourceEvidence: 128 * 1024, reuseEligibilityHash: 64, reusePolicy: 32, reuseRightsUrl: 2000, reuseRightsQuote: 12000, reuseRightsLocator: 500, reuseAttribution: 2000, documentTitle: 600 };

function text(value, name, min, max) {
  if (typeof value !== "string" || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) throw new Error(`Invalid ${name}`);
  if (INTAKE_PHI.test(value)) throw new Error(`Patient-identifying information is not accepted in ${name}`);
  const clean = value.trim();
  if (clean.length < min || clean.length > max) throw new Error(`Invalid ${name}: expected ${min}..${max} characters`);
  return clean;
}

function subject(id) {
  if (typeof id !== "string" || id.length > MAX.id || !(ID.test(id) || LEGACY_ID.test(id) || URN_ID.test(id))) {
    throw new Error("Invalid evidence id");
  }
  return id;
}

function referenceDate(asOf) {
  if (!validDate(asOf)) throw new Error("Invalid asOf: expected a valid YYYY-MM-DD date");
  return asOf;
}

function applicability(item, asOf) {
  const { effectiveDate, endDate } = item;
  let status = "unknown";
  // endDate is inclusive; contradictory or malformed date metadata is never current.
  if (validDate(effectiveDate) && (endDate === undefined || (validDate(endDate) && endDate >= effectiveDate))) {
    status = asOf < effectiveDate ? "future" : endDate !== undefined && asOf > endDate ? "expired" : "current-date-only";
  }
  return {
    status, asOf, authority: false,
    label: "Date comparison only (inclusive endDate). An enacted law does not establish that its provisions or implementing regulations are in force. Scheduled dates do not confirm commencement. No clinical authorization or billing eligibility is established.",
  };
}

function query(filter, limit) {
  return `PREFIX pharm: <${NS}>
SELECT DISTINCT ?id ?type ?claim ?topic ?sourceDocument ?sourceQuote ?reviewStatus ?needsHumanReview ?jurisdiction ?uncertainty ?legalStatus ?effectiveDate ?endDate ?pageNumber ?sourceHash ?sourceDraft ?proposalHash ?curatorProposal ?promptVersion ?sourceEvidence ?publicationStatus ?humanVerification ?reuseEligibilityHash ?reusePolicy ?reuseRightsUrl ?reuseRightsQuote ?reuseRightsLocator ?reuseAttribution ?documentTitle
WHERE {
  ?id a ?type ; pharm:claim ?claim ; pharm:topic ?topic ;
    pharm:sourceDocument ?sourceDocument ; pharm:sourceQuote ?sourceQuote ;
    pharm:reviewStatus ?reviewStatus ; pharm:needsHumanReview ?needsHumanReview .
  VALUES ?type { pharm:ClinicalCandidate }
  FILTER(isIRI(?id) && STRSTARTS(STR(?id), "https://aipharmagent.com/ka/"))
  FILTER(isIRI(?sourceDocument) && STRLEN(STR(?sourceDocument)) <= 2000)
  FILTER((STR(?reviewStatus) = "reviewed" && STR(?needsHumanReview) = "false") ||
    (STR(?reviewStatus) = "automatically-curated" && STR(?needsHumanReview) = "true"))
  FILTER(isLiteral(?claim) && STRLEN(STR(?claim)) > 0 && STRLEN(STR(?claim)) <= 4000)
  FILTER(isLiteral(?topic) && STRLEN(STR(?topic)) > 0 && STRLEN(STR(?topic)) <= 120)
  FILTER(isLiteral(?sourceQuote) && STRLEN(STR(?sourceQuote)) > 0 && STRLEN(STR(?sourceQuote)) <= 12000)
  FILTER NOT EXISTS { ?id pharm:reviewStatus ?otherStatus . FILTER(STR(?otherStatus) != STR(?reviewStatus)) }
  FILTER NOT EXISTS { ?id pharm:needsHumanReview ?otherFlag . FILTER(STR(?otherFlag) != STR(?needsHumanReview)) }
  FILTER NOT EXISTS { ?id a pharm:SourceDraft }
  OPTIONAL { ?id pharm:jurisdiction ?jurisdiction . FILTER(STRLEN(STR(?jurisdiction)) <= 200) }
  OPTIONAL { ?id pharm:uncertainty ?uncertainty . FILTER(STRLEN(STR(?uncertainty)) <= 4000) }
  OPTIONAL { ?id pharm:legalStatus ?legalStatus . FILTER(STRLEN(STR(?legalStatus)) <= 200) }
  OPTIONAL { ?id pharm:effectiveDate ?effectiveDate . FILTER(STRLEN(STR(?effectiveDate)) <= 100) }
  OPTIONAL { ?id pharm:endDate ?endDate . FILTER(STRLEN(STR(?endDate)) <= 100) }
  OPTIONAL { ?id pharm:pageNumber ?pageNumber . FILTER(STRLEN(STR(?pageNumber)) <= 20) }
  OPTIONAL { ?id pharm:sourceHash ?sourceHash }
  OPTIONAL { ?id pharm:sourceDraft ?sourceDraft }
  OPTIONAL { ?id pharm:proposalHash ?proposalHash }
  OPTIONAL { ?id pharm:curatorProposal ?curatorProposal }
  OPTIONAL { ?id pharm:promptVersion ?promptVersion }
  OPTIONAL { ?id pharm:sourceEvidence ?sourceEvidence }
  OPTIONAL { ?id pharm:publicationStatus ?publicationStatus }
  OPTIONAL { ?id pharm:humanVerification ?humanVerification }
  OPTIONAL { ?id pharm:reuseEligibilityHash ?reuseEligibilityHash }
  OPTIONAL { ?id pharm:reusePolicy ?reusePolicy }
  OPTIONAL { ?id pharm:reuseRightsUrl ?reuseRightsUrl }
  OPTIONAL { ?id pharm:reuseRightsQuote ?reuseRightsQuote }
  OPTIONAL { ?id pharm:reuseRightsLocator ?reuseRightsLocator }
  OPTIONAL { ?id pharm:reuseAttribution ?reuseAttribution }
  OPTIONAL { ?id pharm:documentTitle ?documentTitle . FILTER(STRLEN(STR(?documentTitle)) <= 600) }
  FILTER NOT EXISTS { ?id pharm:publicationStatus ?otherPublication . FILTER(!BOUND(?publicationStatus) || STR(?otherPublication) != STR(?publicationStatus)) }
  FILTER NOT EXISTS { ?id pharm:humanVerification ?otherVerification . FILTER(!BOUND(?humanVerification) || STR(?otherVerification) != STR(?humanVerification)) }
  FILTER(STR(?reviewStatus) != "automatically-curated" ||
    (BOUND(?sourceHash) && BOUND(?proposalHash) && BOUND(?promptVersion) && BOUND(?sourceDraft) && BOUND(?curatorProposal) && BOUND(?sourceEvidence) &&
     BOUND(?reuseEligibilityHash) && BOUND(?reusePolicy) && isIRI(?reuseRightsUrl) && BOUND(?reuseRightsQuote) && BOUND(?reuseRightsLocator) && BOUND(?reuseAttribution) &&
     STR(?publicationStatus) = "automatically curated; not human verified" && STR(?humanVerification) = "not-human-verified"))
  FILTER(STR(?reviewStatus) != "reviewed" ||
    ((!BOUND(?publicationStatus) || STR(?publicationStatus) = "human reviewed") && (!BOUND(?humanVerification) || STR(?humanVerification) = "human-verified")))
  ${filter}
}
ORDER BY ?id
LIMIT ${limit}`;
}

// ---- legacy scraper-extracted SWM claims (read-only, never upgraded) ----
function legacyQuery(filter, rowCap) {
  // Kept deliberately small: the daemon's planner returns nothing for this join once several
  // validation FILTERs are added, so every returned field is validated in `legacyEvidence` instead.
  return `PREFIX onto: <${LEGACY}>
PREFIX prov: <https://www.w3.org/ns/prov#>
PREFIX dc: <http://purl.org/dc/elements/1.1/>
SELECT DISTINCT ?id ?claim ?topic ?appliesTo ?sourceDocument ?sourceQuote ?pageNumber ?documentTitle
WHERE {
  ?id a onto:ClinicalClaim ; onto:statement ?claim ; onto:verbatimQuote ?sourceQuote ;
      onto:topic ?topic ; prov:wasDerivedFrom ?sourceDocument .
  OPTIONAL { ?id onto:appliesTo ?appliesTo }
  OPTIONAL { ?id onto:pageNumber ?pageNumber }
  OPTIONAL { ?sourceDocument dc:title ?documentTitle }
  ${filter}
}
ORDER BY ?id
LIMIT ${rowCap}`;
}

export function decodeBinding(binding) {
  if (typeof binding !== "string") return binding?.value;
  // The local daemon emits N-Triples-style quoted literals, unlike standard SPARQL JSON bindings.
  if (binding.startsWith('"')) {
    try { const decoded = JSON.parse(binding); return typeof decoded === "string" ? decoded : undefined; }
    catch {
      // Language-tagged (`"…"@fr`) and typed (`"…"^^<…>`) literals are the same values.
      try {
        const decoded = JSON.parse(binding.replace(/@[A-Za-z][A-Za-z-]*$/u, "").replace(/\^\^<[^>]*>$/u, ""));
        return typeof decoded === "string" ? decoded : undefined;
      } catch { return undefined; }
    }
  }
  return binding;
}

function evidence(row) {
  if (!row || typeof row !== "object") return null;
  const item = {};
  for (const [key, max] of Object.entries(MAX)) {
    const field = decodeBinding(row[key]);
    if (field === undefined) continue;
    if (typeof field !== "string" || field.length > max) return null;
    item[key] = field;
  }
  if (!ID.test(item.id || "") || item.type !== TYPE) return null;
  const automated = item.reviewStatus === "automatically-curated";
  if (automated) {
    if (item.needsHumanReview !== "true" || item.publicationStatus !== "automatically curated; not human verified" || item.humanVerification !== "not-human-verified") return null;
    if (!["sourceHash", "proposalHash", "promptVersion", "sourceDraft", "curatorProposal", "sourceEvidence", "reuseEligibilityHash", "reusePolicy", "reuseRightsUrl", "reuseRightsQuote", "reuseRightsLocator", "reuseAttribution"].every((key) => item[key])) return null;
  } else if (item.reviewStatus !== "reviewed" || item.needsHumanReview !== "false" ||
    (item.publicationStatus !== undefined && item.publicationStatus !== "human reviewed") ||
    (item.humanVerification !== undefined && item.humanVerification !== "human-verified")) return null;
  if (!["claim", "topic", "sourceQuote", "sourceDocument"].every((key) => item[key]?.trim())) return null;
  if (!/^[a-z][a-z0-9+.-]*:[^\s<>"{}|^`\\]+$/iu.test(item.sourceDocument)) return null;
  for (const key of ["sourceHash", "proposalHash", "promptVersion", "reuseEligibilityHash"]) {
    if (key in row && !/^[a-f0-9]{64}$/.test(item[key] || "")) return null;
  }
  for (const [key, prefix, hashKey] of [["sourceDraft", "urn:aipharmagent:source-draft:", "sourceHash"], ["curatorProposal", "urn:aipharmagent:curator-proposal:", "proposalHash"]]) {
    if (key in row && (!item[key]?.startsWith(prefix) || !/^[a-f0-9]{64}$/.test(item[key].slice(prefix.length)) || (item[hashKey] !== undefined && item[key] !== prefix + item[hashKey]))) return null;
  }
  for (const key of ["reusePolicy", "reuseRightsUrl", "reuseRightsQuote", "reuseRightsLocator", "reuseAttribution"]) {
    if (!(key in row)) continue;
    if (!item[key]?.trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(item[key]) || INTAKE_PHI.test(item[key])) return null;
  }
  if ("reusePolicy" in row && !["OPQ-partial-reproduction", "INESSS-attribution", "INESSS-noncommercial-attribution", "CC-BY-4.0", "CC0-1.0"].includes(item.reusePolicy)) return null;
  if ("reuseRightsUrl" in row) {
    try { assertPublicIds({ sourceDocument: item.reuseRightsUrl }, "reuseRightsUrl"); }
    catch { return null; }
    if (!item.reuseRightsUrl?.startsWith("https://")) return null;
  }
  if ("sourceEvidence" in row) {
    try {
      item.sourceEvidence = parseSourceEvidence(item);
      if (!item.sourceEvidence || item.sourceEvidence.some((passage) => {
        if (INTAKE_PHI.test(passage.sourceQuote) || INTAKE_PHI.test(passage.sourceDocument)) return true;
        assertPublicIds(passage, "sourceEvidence");
        const provenance = passage.sourceDocument.toLowerCase();
        return provenance.startsWith("urn:aipharmagent:contribution:") || provenance.startsWith("urn:aipharmagent:aqpp-msss-2025:")
          || /^urn:[^?#]*(?:conversation|chat|patient|clinical-record|medical-record)(?::|$)/.test(provenance);
      })) return null;
    } catch { return null; }
  }
  // JSON-LD writer stores booleans as string literals, not xsd:boolean.
  item.needsHumanReview = automated;
  item.useTimeWarning = "A pharmacist must verify clinical applicability and any proposed patient-specific action at use time. SWM retrieval is not certification of clinical correctness, legal authority or billing eligibility.";
  return item;
}

// A local name is the readable part of a SWM IRI (`…/topic/gastro-intestinal`). It is display-only:
// the canonical identifier stays in `id`, `sourceDocument` and the evidence warnings.
function localName(iri) {
  if (typeof iri !== "string") return undefined;
  const tail = iri.split(/[#/]/).filter(Boolean).pop() ?? "";
  let decoded = tail;
  try { decoded = decodeURIComponent(tail); } catch { /* keep the raw tail */ }
  return /^[A-Za-z0-9._~-]{1,120}$/u.test(decoded) ? decoded : undefined;
}

// Legacy Schema B items carry no curated receipt. They are returned as scraper-extracted and
// explicitly not human verified; nothing here can promote them to reviewed.
function legacyEvidence(row) {
  if (!row || typeof row !== "object") return null;
  const id = decodeBinding(row.id);
  const claim = decodeBinding(row.claim);
  const sourceQuote = decodeBinding(row.sourceQuote);
  const sourceDocument = decodeBinding(row.sourceDocument);
  const topic = decodeBinding(row.topic);
  if (typeof id !== "string" || !LEGACY_ID.test(id)) return null;
  if (typeof sourceDocument !== "string" || !/^https:\/\/aipharmagent\.org\/[^\s<>"{}|^`\\\u0000-\u001f\u007f]+$/u.test(sourceDocument)) return null;
  if (typeof topic !== "string" || !topic.startsWith("https://aipharmagent.org/topic/")) return null;
  for (const [name, field, max] of [["claim", claim, 4000], ["sourceQuote", sourceQuote, 12000]]) {
    if (typeof field !== "string" || !field.trim() || field.length > max
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(field) || INTAKE_PHI.test(field)) return null;
  }
  const pageNumber = decodeBinding(row.pageNumber);
  if (pageNumber !== undefined && (typeof pageNumber !== "string" || !/^\d{1,6}$/.test(pageNumber))) return null;
  const documentTitle = decodeBinding(row.documentTitle);
  if (documentTitle !== undefined && (typeof documentTitle !== "string" || !documentTitle.trim()
    || documentTitle.length > MAX.documentTitle || INTAKE_PHI.test(documentTitle))) return null;
  const appliesTo = decodeBinding(row.appliesTo);
  const concept = typeof appliesTo === "string" && appliesTo.startsWith("https://aipharmagent.org/concept/") ? localName(appliesTo) : undefined;
  try { assertPublicIds({ sourceDocument }, "legacyEvidence"); } catch { return null; }
  return {
    id, type: LEGACY_TYPE, claim, topic: localName(topic), sourceDocument, sourceQuote,
    ...(pageNumber === undefined ? {} : { pageNumber }),
    ...(documentTitle === undefined ? {} : { documentTitle }),
    appliesTo: concept ? [concept] : [],
    reviewStatus: "scraper-extracted", needsHumanReview: true,
    publicationStatus: "scraper-extracted; not human verified", humanVerification: "not-human-verified",
    useTimeWarning: "A pharmacist must verify clinical applicability and any proposed patient-specific action at use time. SWM retrieval is not certification of clinical correctness, legal authority or billing eligibility.",
  };
}

async function queryRows(sparql, limit, request) {
  const payload = await request("POST", "/api/query", {
    sparql, contextGraphId: "aipharmagent", view: "shared-working-memory",
  }, { timeoutMs: 20000 });
  const rows = payload?.result?.bindings ?? payload?.results?.bindings ?? payload?.result?.results?.bindings;
  if (!Array.isArray(rows)) throw new Error("Invalid evidence query response");
  // Fail closed instead of silently scanning an unbounded daemon response.
  if (rows.length > limit) throw new Error("Evidence query exceeded result limit");
  return rows;
}

function candidates(rows) {
  return rows.map(evidence).filter(Boolean).map((item) => ({ ...item, curatorWarnings: [], applicability: undefined }));
}

function legacyCandidates(rows) {
  const byId = new Map();
  for (const row of rows) {
    const item = legacyEvidence(row);
    if (!item) continue;
    const existing = byId.get(item.id);
    if (existing) {
      for (const concept of item.appliesTo) if (!existing.appliesTo.includes(concept)) existing.appliesTo.push(concept);
      continue;
    }
    byId.set(item.id, { ...item, curatorWarnings: [], applicability: undefined });
  }
  return [...byId.values()].map((item) => ({ ...item, appliesTo: [...item.appliesTo].sort() }));
}

// Curator warnings exist only on the curated aipharmagent.com schema. Legacy claims are not queried.
async function hydrateWarnings(items, request) {
  const ids = new Set(items.filter((item) => ID.test(item.id)).map((item) => subject(item.id)));
  if (!ids.size) return items.map((item) => ({ ...item, curatorWarnings: [] }));
  const payload = await request("POST", "/api/query", {
    sparql: `PREFIX pharm: <${NS}>
SELECT DISTINCT ?id ?warning
WHERE {
  VALUES ?id { ${[...ids].map((id) => `<${id}>`).join(" ")} }
  ?id pharm:curatorWarnings ?warning .
}
LIMIT 401`, contextGraphId: "aipharmagent", view: "shared-working-memory",
  }, { timeoutMs: 20000 });
  const warnings = payload?.result?.bindings ?? payload?.results?.bindings ?? payload?.result?.results?.bindings;
  if (!Array.isArray(warnings)) throw new Error("Invalid evidence warnings response");
  if (warnings.length > 400) throw new Error("Evidence warnings exceeded result limit");
  const byId = new Map([...ids].map((id) => [id, new Set()]));
  for (const row of warnings) {
    const id = decodeBinding(row?.id);
    const warning = decodeBinding(row?.warning);
    // Curator text may contain line breaks; reject other control characters and known identifiers.
    if (!byId.has(id) || typeof warning !== "string" || !warning.trim() || warning.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(warning) || INTAKE_PHI.test(warning)) throw new Error("Invalid evidence warning");
    byId.get(id).add(warning);
    if (byId.get(id).size > 20) throw new Error("Evidence warnings exceeded per-item limit");
  }
  return items.map((item) => ({ ...item, curatorWarnings: byId.has(item.id) ? [...byId.get(item.id)] : [] }));
}

const FRENCH_STEM_ACCENTS = [
  [/\bdiabete/g, "diabète"],
  [/\bpenurie/g, "pénurie"],
  [/\bmedicament/g, "médicament"],
  [/\bdelegation/g, "délégation"],
  [/\breglement/g, "règlement"],
  [/\bevaluation/g, "évaluation"],
  [/\btherapie/g, "thérapie"],
  [/\bgeriatrie/g, "gériatrie"],
  [/\bpediatrie/g, "pédiatrie"],
  [/\breclamation/g, "réclamation"],
  [/\bcephalee/g, "céphalée"],
  [/\bdeontologie/g, "déontologie"],
  [/\bdelivrance/g, "délivrance"],
  [/\bhepatite/g, "hépatite"],
  [/\brenal/g, "rénal"],
  [/\banemie/g, "anémie"],
  [/\betude/g, "étude"],
  [/\bsecurite/g, "sécurité"],
  [/\bactivite/g, "activité"],
  [/\bdemence/g, "démence"],
  [/\bfievre/g, "fièvre"],
];

// Search terms are matched literally, compacted (`PL 67` -> `pl67`), and across common French diacritics.
export function variantsOf(term) {
  const lower = term.toLowerCase();
  const compact = lower.replace(/[\s\-.\u2010\u2011\u2013\u2014'\u2019_/]+/gu, "");
  let accented = lower;
  for (const [pattern, replacement] of FRENCH_STEM_ACCENTS) accented = accented.replace(pattern, replacement);
  const stripped = lower.normalize("NFD").replace(/\p{Diacritic}/gu, "");
  return [...new Set([lower, compact, accented, stripped].filter((variant) => variant && variant.length >= 2))].slice(0, 4);
}

export function textClause(fields, variants) {
  const perVariant = variants.map((variant) => {
    const literal = JSON.stringify(variant);
    return `(${fields.map((field) => `CONTAINS(LCASE(STR(${field})), ${literal})`).join(" || ")})`;
  });
  return perVariant.join(" || ");
}

function searchFields(item) {
  return [item.claim, item.topic, item.sourceQuote, item.sourceDocument, item.documentTitle,
    ...(item.appliesTo ?? []), ...(item.sourceEvidence ?? []).map((passage) => passage.sourceQuote)]
    .filter((field) => typeof field === "string").map((field) => field.toLowerCase());
}

function score(item, variants) {
  const fields = searchFields(item);
  let best = 0;
  for (const field of fields) {
    for (const [index, variant] of variants.entries()) {
      if (field.includes(variant)) best = Math.max(best, index === 0 ? 3 : 2);
    }
  }
  return best;
}

function matches(item, variants, topic) {
  const hit = searchFields(item).some((field) => variants.some((variant) => field.includes(variant)));
  return hit && (topic === undefined || String(item.topic ?? "").toLowerCase() === topic.toLowerCase());
}

/** Returns eligible source-backed SWM candidates with distinct automated/legacy review status. */
export async function searchEvidence({ term, topic, limit = 5, asOf = new Date().toISOString().slice(0, 10) }, request = dkgRequest) {
  asOf = referenceDate(asOf);
  term = text(term, "term", 2, 120);
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error("Invalid limit: expected integer 1..20");
  if (topic !== undefined) topic = text(topic, "topic", 2, 120);
  // JSON string escaping is SPARQL-compatible after rejecting control characters.
  const variants = variantsOf(term);
  const filterA = `FILTER(${textClause(["?claim", "?topic", "?sourceQuote", "?sourceDocument", "?sourceEvidence", "?documentTitle"], variants)})`;
  const filterB = `FILTER(${textClause(["?claim", "?topic", "?appliesTo", "?sourceDocument", "?documentTitle"], variants)})`;
  // Both schemas are read from SWM only; neither query can reach drafts.
  const rowsA = await queryRows(query(filterA, limit), limit, request);
  // `appliesTo` fans one claim out into several rows, so a claim limit would truncate concepts (or
  // return fewer distinct claims). A bounded row cap keeps every concept of the returned claims.
  const legacyRowCap = Math.max(limit * 8, 100);
  const rowsB = await queryRows(legacyQuery(filterB, legacyRowCap), legacyRowCap, request);
  const items = [...candidates(rowsA), ...legacyCandidates(rowsB)]
    .filter((item) => matches(item, variants, topic))
    .sort((left, right) => score(right, variants) - score(left, variants) || left.id.localeCompare(right.id))
    .slice(0, limit);
  if (!items.length) return items;
  const hydrated = await hydrateWarnings(items, request);
  return hydrated.map((item) => ({ ...item, applicability: applicability(item, asOf) }));
}

/** Returns one eligible SWM evidence item, or null; never reads drafts/working memory. */
export async function getEvidence({ id, asOf = new Date().toISOString().slice(0, 10) }, request = dkgRequest) {
  asOf = referenceDate(asOf);
  subject(id);
  // A legacy claim can carry several `appliesTo` values, so its single-entity read is bounded at 200.
  const rows = LEGACY_ID.test(id)
    ? legacyCandidates(await queryRows(legacyQuery(`VALUES ?id { <${id}> }`, 200), 200, request))
    : candidates(await queryRows(query(`VALUES ?id { <${id}> }`, 1), 1, request));
  const item = rows.find((row) => row.id === id);
  if (!item) return null;
  const [hydrated] = await hydrateWarnings([item], request);
  return { ...hydrated, applicability: applicability(hydrated, asOf) };
}
