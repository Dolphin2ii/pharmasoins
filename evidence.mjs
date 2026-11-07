import { dkgRequest } from "./scripts/dkg.mjs";
import { assertPublicIds, INTAKE_PHI, validDate } from "./scripts/curate.mjs";
import { parseSourceEvidence } from "./scripts/source-evidence.mjs";

const NS = "https://aipharmagent.com/ontology#";
const TYPE = `${NS}ClinicalCandidate`;
const ID = /^https:\/\/aipharmagent\.com\/ka\/[^\s<>"{}|^`\\\u0000-\u001f\u007f]+$/u;
const MAX = { id: 2000, type: 100, claim: 4000, topic: 120, sourceDocument: 2000, sourceQuote: 12000, reviewStatus: 32, needsHumanReview: 5, publicationStatus: 80, humanVerification: 40, jurisdiction: 200, uncertainty: 4000, legalStatus: 200, effectiveDate: 100, endDate: 100, pageNumber: 20, sourceHash: 64, sourceDraft: 95, proposalHash: 64, curatorProposal: 99, promptVersion: 64, sourceEvidence: 128 * 1024, reuseEligibilityHash: 64, reusePolicy: 32, reuseRightsUrl: 2000, reuseRightsQuote: 12000, reuseRightsLocator: 500, reuseAttribution: 2000 };

function text(value, name, min, max) {
  if (typeof value !== "string" || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) throw new Error(`Invalid ${name}`);
  if (INTAKE_PHI.test(value)) throw new Error(`Patient-identifying information is not accepted in ${name}`);
  const clean = value.trim();
  if (clean.length < min || clean.length > max) throw new Error(`Invalid ${name}: expected ${min}..${max} characters`);
  return clean;
}

function subject(id) {
  if (typeof id !== "string" || id.length > MAX.id || !ID.test(id)) throw new Error("Invalid evidence id");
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
SELECT DISTINCT ?id ?type ?claim ?topic ?sourceDocument ?sourceQuote ?reviewStatus ?needsHumanReview ?jurisdiction ?uncertainty ?legalStatus ?effectiveDate ?endDate ?pageNumber ?sourceHash ?sourceDraft ?proposalHash ?curatorProposal ?promptVersion ?sourceEvidence ?publicationStatus ?humanVerification ?reuseEligibilityHash ?reusePolicy ?reuseRightsUrl ?reuseRightsQuote ?reuseRightsLocator ?reuseAttribution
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

function value(binding) {
  if (typeof binding !== "string") return binding?.value;
  // The local daemon emits N-Triples-style quoted literals, unlike standard SPARQL JSON bindings.
  if (binding.startsWith('"')) {
    try { const decoded = JSON.parse(binding); return typeof decoded === "string" ? decoded : undefined; }
    catch { return undefined; }
  }
  return binding;
}

function evidence(row) {
  if (!row || typeof row !== "object") return null;
  const item = {};
  for (const [key, max] of Object.entries(MAX)) {
    const field = value(row[key]);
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

async function retrieve(sparql, limit, request, asOf) {
  const payload = await request("POST", "/api/query", {
    sparql, contextGraphId: "aipharmagent", view: "shared-working-memory",
  }, { timeoutMs: 20000 });
  const rows = payload?.result?.bindings ?? payload?.results?.bindings ?? payload?.result?.results?.bindings;
  if (!Array.isArray(rows)) throw new Error("Invalid evidence query response");
  // Fail closed instead of silently scanning an unbounded daemon response.
  if (rows.length > limit) throw new Error("Evidence query exceeded result limit");
  const items = rows.map(evidence).filter(Boolean).map((item) => ({ ...item, curatorWarnings: [], applicability: applicability(item, asOf) }));
  if (!items.length) return items;
  const ids = new Set(items.map((item) => subject(item.id)));
  const warningPayload = await request("POST", "/api/query", {
    sparql: `PREFIX pharm: <${NS}>
SELECT DISTINCT ?id ?warning
WHERE {
  VALUES ?id { ${[...ids].map((id) => `<${id}>`).join(" ")} }
  ?id pharm:curatorWarnings ?warning .
}
LIMIT 401`, contextGraphId: "aipharmagent", view: "shared-working-memory",
  }, { timeoutMs: 20000 });
  const warnings = warningPayload?.result?.bindings ?? warningPayload?.results?.bindings ?? warningPayload?.result?.results?.bindings;
  if (!Array.isArray(warnings)) throw new Error("Invalid evidence warnings response");
  if (warnings.length > 400) throw new Error("Evidence warnings exceeded result limit");
  const byId = new Map([...ids].map((id) => [id, new Set()]));
  for (const row of warnings) {
    const id = value(row?.id);
    const warning = value(row?.warning);
    // Curator text may contain line breaks; reject other control characters and known identifiers.
    if (!byId.has(id) || typeof warning !== "string" || !warning.trim() || warning.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(warning) || INTAKE_PHI.test(warning)) throw new Error("Invalid evidence warning");
    byId.get(id).add(warning);
    if (byId.get(id).size > 20) throw new Error("Evidence warnings exceeded per-item limit");
  }
  return items.map((item) => ({ ...item, curatorWarnings: [...byId.get(item.id)] }));
}

/** Returns eligible source-backed SWM candidates with distinct automated/legacy review status. */
export async function searchEvidence({ term, topic, limit = 5, asOf = new Date().toISOString().slice(0, 10) }, request = dkgRequest) {
  asOf = referenceDate(asOf);
  term = text(term, "term", 2, 120);
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error("Invalid limit: expected integer 1..20");
  if (topic !== undefined) topic = text(topic, "topic", 2, 120);
  // JSON string escaping is SPARQL-compatible after rejecting control characters.
  const literal = JSON.stringify(term.toLowerCase());
  const filter = `FILTER(CONTAINS(LCASE(STR(?claim)), ${literal}) || CONTAINS(LCASE(STR(?topic)), ${literal}) || CONTAINS(LCASE(STR(?sourceQuote)), ${literal}) || CONTAINS(LCASE(STR(?sourceEvidence)), ${literal}))${topic === undefined ? "" : `\n  FILTER(LCASE(STR(?topic)) = ${JSON.stringify(topic.toLowerCase())})`}`;
  const rows = await retrieve(query(filter, limit), limit, request, asOf);
  return rows.filter((row) => [row.claim, row.topic, row.sourceQuote, ...(row.sourceEvidence ?? []).map((passage) => passage.sourceQuote)].some((field) => field.toLowerCase().includes(term.toLowerCase())) && (topic === undefined || row.topic.toLowerCase() === topic.toLowerCase()));
}

/** Returns one eligible SWM evidence item, or null; never reads drafts/working memory. */
export async function getEvidence({ id, asOf = new Date().toISOString().slice(0, 10) }, request = dkgRequest) {
  asOf = referenceDate(asOf);
  subject(id);
  const rows = await retrieve(query(`VALUES ?id { <${id}> }`, 1), 1, request, asOf);
  return rows.find((row) => row.id === id) ?? null;
}
