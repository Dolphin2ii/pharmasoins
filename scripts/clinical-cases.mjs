import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { searchEvidence } from "../evidence.mjs";

const fixture = JSON.parse(await readFile(new URL("../fixtures/clinical-cases.json", import.meta.url), "utf8"));
export const cases = fixture.cases;
const TYPE = "https://aipharmagent.com/ontology#ClinicalCandidate";
const officialHosts = new Set(["inesss.qc.ca", "www.inesss.qc.ca", "opq.org", "www.opq.org", "ramq.gouv.qc.ca", "www.ramq.gouv.qc.ca", "legisquebec.gouv.qc.ca", "www.legisquebec.gouv.qc.ca", "publicationsduquebec.gouv.qc.ca", "www.publicationsduquebec.gouv.qc.ca"]);
const date = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith("0000") && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
function sourceUrl(value, official = false) {
  if (!text(value, 2000)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && (!official || officialHosts.has(url.hostname));
  } catch { return false; }
}

function rejection(item, requirement, asOf) {
  if (!item || typeof item !== "object") return "invalid-evidence";
  if ((item.contextGraphId !== undefined && item.contextGraphId !== "aipharmagent") || (item.graph !== undefined && item.graph !== "aipharmagent")) return "wrong-graph";
  if (item.type === TYPE && item.reviewStatus === "automatically-curated" && item.needsHumanReview === true && item.publicationStatus === "automatically curated; not human verified" && item.humanVerification === "not-human-verified") return "automated-discovery-requires-applicability-assessment";
  if (item.type !== TYPE || item.reviewStatus !== "reviewed" || item.needsHumanReview !== false) return "not-reviewed-clinical-evidence";
  if (!text(item.id, 2000) || !/^https:\/\/aipharmagent\.com\/ka\/[^\s<>]+$/u.test(item.id) || !sourceUrl(item.sourceDocument) || !text(item.sourceQuote, 12000) || !text(item.claim, 4000)) return "missing-source-provenance";
  if (item.topic !== requirement.topic || ![item.claim, item.topic, item.sourceQuote].some((value) => value.toLowerCase().includes(requirement.term.toLowerCase()))) return "requirement-not-covered";
  if (item.jurisdiction !== "QC") return "jurisdiction-unconfirmed";
  // Only explicit absence of uncertainty passes; missing metadata is not reassurance.
  if (item.uncertainty !== "none") return "uncertainty-unresolved";
  if (!date(item.effectiveDate) || (item.endDate !== undefined && (!date(item.endDate) || item.endDate < item.effectiveDate))) return "applicability-unknown";
  if (item.effectiveDate > asOf) return "future";
  if (item.endDate !== undefined && item.endDate < asOf) return "expired";
  if (item.applicability?.status !== "current-date-only" || item.applicability.asOf !== asOf || item.applicability.authority !== false) return "applicability-unconfirmed";
  return null;
}

function externalSource(item, asOf) {
  if (!item || !sourceUrl(item.url, true) || !text(item.title, 300) || !text(item.quote, 4000) || !date(item.sourceDate) || item.sourceDate > asOf || item.accessedOn !== asOf) return null;
  return { origin: "web", url: item.url, title: item.title, quote: item.quote, sourceDate: item.sourceDate, accessedOn: item.accessedOn, reviewed: false, authority: false };
}

/** Evidence routing only: no clinical advice, authorization, or automatic web promotion. */
export async function queryCase({ caseId, search = searchEvidence, browse, asOf = new Date().toISOString().slice(0, 10) }) {
  const selected = cases.find((item) => item.id === caseId);
  if (!selected) throw new Error("Unknown synthetic case");
  if (!date(asOf)) throw new Error("Invalid asOf date");
  const requirements = [];
  for (const requirement of selected.requirements) {
    try {
      // Do not send the scenario, arbitrary user text, or patient data to either provider.
      const rows = await search({ term: requirement.term, topic: requirement.topic, limit: 5, asOf });
      if (!Array.isArray(rows) || rows.length > 5) throw new Error("Invalid search response");
      const evidence = rows.map((item) => {
        const reason = rejection(item, requirement, asOf);
        return { origin: "graph", contextGraphId: "aipharmagent", publicationStatus: item?.publicationStatus ?? null, humanVerification: item?.humanVerification ?? null, sourceEvidence: item?.sourceEvidence ?? [], curatorWarnings: item?.curatorWarnings ?? [], accepted: reason === null, reason, id: text(item?.id, 2000) ? item.id : null, sourceDocument: sourceUrl(item?.sourceDocument) ? item.sourceDocument : null, sourceQuote: text(item?.sourceQuote, 12000) ? item.sourceQuote : null, effectiveDate: date(item?.effectiveDate) ? item.effectiveDate : null, endDate: date(item?.endDate) ? item.endDate : null, applicability: reason === null ? "current-date-only" : null, authority: false };
      });
      requirements.push({ id: requirement.id, sufficient: evidence.some((item) => item.accepted), evidence });
    } catch {
      requirements.push({ id: requirement.id, sufficient: false, evidence: [], error: "graph-search-failed" });
    }
  }
  const graphSufficient = requirements.every((item) => item.sufficient) && !selected.requiresAuthorityVerification;
  const result = { caseId, synthetic: true, asOf, graphSufficient, status: graphSufficient ? "graph-evidence-ready-for-clinical-review" : "web-research-needed", requirements, clinicalReviewRequired: true, authority: false, adviceGenerated: false, web: { attempted: false, status: "not-needed", sources: [] } };
  if (graphSufficient) return result;
  result.web = { attempted: false, status: "unavailable", query: selected.webQuery, sources: [] };
  if (typeof browse !== "function") return result;
  result.web.attempted = true;
  try {
    const rows = await browse({ query: selected.webQuery, asOf, limit: 5 });
    if (!Array.isArray(rows) || rows.length > 5) throw new Error("Invalid browse response");
    result.web.sources = rows.map((item) => externalSource(item, asOf)).filter(Boolean);
    result.web.status = result.web.sources.length ? "sources-found-review-required" : "no-usable-official-sources";
  } catch {
    result.web.status = "failed";
  }
  // Web retrieval never resolves a clinical or legal decision without human review.
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help")) {
    console.log("Usage: node scripts/clinical-cases.mjs [--live] [--case CASE_ID]\nDefault: list synthetic cases. --live: read-only graph queries and unresolved official web-research tasks; no browser is configured.");
    return;
  }
  const caseIndex = args.indexOf("--case");
  if (args.some((arg, index) => arg !== "--live" && arg !== "--case" && !(caseIndex >= 0 && index === caseIndex + 1)) || (caseIndex >= 0 && (!args[caseIndex + 1] || !cases.some((item) => item.id === args[caseIndex + 1])))) throw new Error("Invalid arguments; use --help");
  const selected = caseIndex < 0 ? cases : cases.filter((item) => item.id === args[caseIndex + 1]);
  if (!args.includes("--live")) {
    console.log(JSON.stringify({ notice: fixture.notice, cases: selected }, null, 2));
    return;
  }
  const results = [];
  for (const item of selected) results.push(await queryCase({ caseId: item.id }));
  console.log(JSON.stringify({ notice: fixture.notice, mode: "live-read-only-graph-no-browser", results }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error("Clinical case runner failed; use --help. No clinical answer generated."); process.exitCode = 1; });
}
