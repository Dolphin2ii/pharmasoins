import { readFileSync } from "node:fs";

const checklist = JSON.parse(readFileSync(new URL("../billing-requirements.json", import.meta.url), "utf8"));
const fields = new Set(checklist.requirements.map(({ field }) => field));
const keys = new Set(["field", "serviceType", "claim", "sourceDocument", "sourceQuote", "sourceLocator", "sourceRole", "sourceDate", "sourceVersion", "primarySource", "sourceVerified", "reviewStatus", "needsHumanReview", "jurisdiction", "effectiveDate", "endDate"]);

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function text(value, max = 4000) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f-\u009f]/u.test(value);
}

function officialSource(item) {
  try {
    const url = new URL(item.sourceDocument);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
    if (item.sourceRole === "ramq-instruction") return url.hostname === "www.ramq.gouv.qc.ca";
    if (item.sourceRole === "law") return ["www.legisquebec.gouv.qc.ca", "www.publicationsduquebec.gouv.qc.ca"].includes(url.hostname);
    if (item.sourceRole === "entente") return ["www.ramq.gouv.qc.ca", "www.msss.gouv.qc.ca", "publications.msss.gouv.qc.ca"].includes(url.hostname);
    return false;
  } catch { return false; }
}

function issues(item, requirement, serviceDate) {
  const reasons = [];
  if (!requirement.roles.includes(item.sourceRole)) reasons.push("source-role-mismatch");
  if (!officialSource(item)) reasons.push("unaccepted-primary-source");
  if (item.primarySource !== true || item.sourceVerified !== true) reasons.push("primary-verification-missing");
  if (item.reviewStatus !== "reviewed" || item.needsHumanReview !== false) reasons.push("human-review-missing");
  if (item.jurisdiction !== "QC") reasons.push("jurisdiction-mismatch");
  if (!["serviceType", "claim", "sourceQuote", "sourceLocator", "sourceVersion"].every((key) => text(item[key]))) reasons.push("source-detail-missing");
  if (!validDate(item.sourceDate)) reasons.push("source-date-unknown");
  // Publication date is not commencement; later publications can document retroactive terms.
  if (!validDate(item.effectiveDate) || (item.endDate !== undefined && (!validDate(item.endDate) || item.endDate < item.effectiveDate))) reasons.push("effective-window-unknown");
  else if (serviceDate < item.effectiveDate) reasons.push("future-for-service-date");
  else if (item.endDate !== undefined && serviceDate > item.endDate) reasons.push("expired-for-service-date");
  return reasons;
}

/** Checks reference metadata only. Trusted, independently reviewed evidence must be supplied by the caller. */
export function assessClaimEvidence(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => !["serviceDate", "evidence"].includes(key))) throw new Error("Expected { serviceDate, evidence }");
  const { serviceDate, evidence } = input;
  if (!validDate(serviceDate)) throw new Error("Invalid serviceDate: expected valid YYYY-MM-DD");
  if (!Array.isArray(evidence) || evidence.length > 200) throw new Error("Invalid evidence: expected array of at most 200 items");
  for (const item of evidence) {
    if (!item || typeof item !== "object" || Array.isArray(item) || !fields.has(item.field) || Object.keys(item).some((key) => !keys.has(key))) throw new Error("Invalid evidence item or unknown checklist field");
    if (Object.values(item).some((value) => value !== undefined && typeof value !== "string" && typeof value !== "boolean")) throw new Error("Evidence values must be strings or booleans");
    if (Object.values(item).some((value) => typeof value === "string" && (value.length > 12000 || /[\u0000-\u001f\u007f-\u009f]/u.test(value)))) throw new Error("Invalid evidence text");
  }
  const serviceTypes = new Set(evidence.map((item) => item.serviceType).filter((value) => text(value)));
  const requirements = checklist.requirements.map((requirement) => {
    const candidates = evidence.filter((item) => item.field === requirement.field);
    const assessed = candidates.map((item) => ({ sourceDocument: item.sourceDocument ?? null, reasons: issues(item, requirement, serviceDate) }));
    if (serviceTypes.size > 1) for (const item of assessed) item.reasons.push("mixed-service-types");
    const covered = assessed.some(({ reasons }) => reasons.length === 0);
    return { field: requirement.field, status: covered ? "reference-covered" : "missing-evidence", question: covered ? null : requirement.question, sources: assessed };
  });
  return {
    decision: "pharmacist-review-required",
    checklistVersion: checklist.version,
    serviceDate,
    referenceChecklistComplete: requirements.every(({ status }) => status === "reference-covered"),
    requirements,
    missingEvidenceQuestions: requirements.filter(({ question }) => question !== null).map(({ field, question }) => ({ field, question })),
    limitation: "Reference coverage only, not permission to practise or bill, a clinical verdict, a payable amount or a claimability decision. Patient eligibility, insurance, actual service delivery, encounter history and required documentation need authorized record review. Actual billed, submitted or paid status cannot be known without an authorized billing record.",
  };
}
