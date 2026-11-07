import fs from "node:fs";

const checklist = JSON.parse(fs.readFileSync(new URL("../coverage.json", import.meta.url), "utf8"));
const nonempty = (value) => typeof value === "string" && value.trim().length > 0;

function sourceURI(value) {
  try {
    const url = new URL(typeof value === "string" ? value : value?.["@id"]);
    return ["https:", "http:"].includes(url.protocol) && Boolean(url.hostname);
  } catch { return false; }
}

/** Evidence inventory only: never a permission, billing decision or completeness certificate. */
export function assessCoverage(payloads) {
  if (!Array.isArray(payloads)) throw new TypeError("Expected an array of evidence payloads");
  const entries = payloads.flatMap((payload) => Array.isArray(payload?.["@graph"]) ? payload["@graph"] : [payload]);
  const supported = entries.filter((entry) => entry &&
    ["pharm:ClinicalCandidate", "https://aipharmagent.com/ontology#ClinicalCandidate"].includes(entry["@type"]) &&
    entry.jurisdiction === checklist.jurisdiction && sourceURI(entry.sourceDocument) &&
    nonempty(entry.sourceQuote) && (nonempty(entry.claim) || nonempty(entry.recommendation)));
  const reviewed = supported.filter((entry) => entry.reviewStatus === "reviewed" && entry.needsHumanReview === false &&
    entry.humanVerification !== "not-human-verified" && entry.publicationStatus !== "automatically curated; not human verified" &&
    nonempty(entry.reviewedBy) && /^\d{4}-\d{2}-\d{2}$/.test(entry.reviewedAt || "") &&
    Number.isFinite(Date.parse(`${entry.reviewedAt}T00:00:00Z`)));
  const automatic = supported.filter((entry) => entry.reviewStatus === "automatically-curated" && entry.needsHumanReview === true &&
    entry.publicationStatus === "automatically curated; not human verified" && entry.humanVerification === "not-human-verified" &&
    /^[a-f0-9]{64}$/.test(entry.sourceHash || "") && /^[a-f0-9]{64}$/.test(entry.proposalHash || "") &&
    !entry.reviewedBy && !entry.reviewedAt);
  const requirements = checklist.topics.flatMap((topic) => topic.requirements.map((requirement) => {
    const matches = (entry) => entry.coverageTopic === requirement.id && entry.coverageDomain === requirement.domain &&
      requirement.sourceAuthorityNeeds.includes(entry.sourceAuthority);
    const evidenceCount = reviewed.filter(matches).length;
    const automaticallyCuratedCount = automatic.filter(matches).length;
    return { id: requirement.id, topic: topic.id, domain: requirement.domain, status: evidenceCount ? "covered" : "unknown", evidenceCount,
      humanReviewedCount: evidenceCount, automaticallyCuratedCount };
  }));
  const summarize = (items) => ({ total: items.length, covered: items.filter((item) => item.status === "covered").length, missing: items.filter((item) => item.status === "unknown").length });
  return {
    version: checklist.version,
    jurisdiction: checklist.jurisdiction,
    ...summarize(requirements),
    humanReviewedCount: reviewed.length,
    automaticallyCuratedCount: automatic.length,
    automaticallyCuratedRequirements: requirements.filter((item) => item.automaticallyCuratedCount > 0).length,
    accounting: "local-publication-inventory; not remote readback or clinical verification",
    byDomain: Object.fromEntries(["legal", "clinical", "billing", "governance"].map((domain) => [domain, summarize(requirements.filter((item) => item.domain === domain))])),
    requirements,
  };
}
