#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { isIP } from "node:net";
import { parseSourceEvidence } from "./source-evidence.mjs";
import { createHash, randomUUID } from "node:crypto";
import { GRAPH_ID, chunk, dkgRequest, ensureGraph, slug, triplesForEntity } from "./dkg.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const inbox = process.env.AIPHARM_INBOX || path.join(root, "inbox");
const dryRun = process.argv.includes("--dry-run");
const slugArg = process.argv.find((arg) => arg.startsWith("--slug="))?.slice(7)
  || (process.argv.includes("--slug") ? process.argv[process.argv.indexOf("--slug") + 1] : "");

const PATIENT_IDENTIFIERS = [
  String.raw`\b[A-Z]{4}\d{8}\b`,
  String.raw`\b\d{3}[\s-]\d{3}[\s-]\d{3}\b`,
  String.raw`\b(?:NAM|NAS|RAMQ|SIN)\s*[:#-]?\s*\d{9}\b`,
  String.raw`\b(?:MRN|medical\s+record(?:\s+(?:number|id))?|patient\s+(?:id|identifier|number)|(?:numéro|numero|no)\s+(?:de\s+)?dossier|(?:lab(?:oratory)?|specimen|accession)\s*(?:id|number|no|#))\s*[:#=-]?\s*[a-z0-9-]*\d[a-z0-9-]*\b`,
  String.raw`\b(?:patient|patiente)\s*:\s*[A-ZÀ-Ý][A-Za-zÀ-ÿ'’-]+`,
  String.raw`\b(?:nom\s+(?:du|de\s+la)\s+patient|patient\s+name)\s*:\s*\S+`,
  String.raw`\b(?:date\s+de\s+naissance|naissance|DOB|born|né(?:e)?\s+le)\s*[:=-]?\s*(?:(?:19|20)\d{2}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/](?:19|20)\d{2}|\d{1,2}\s+[a-zéû]+\s+(?:19|20)\d{2})\b`,
];
// Keep name capitalization meaningful without making identifier/DOB checks case-sensitive.
// The name rule must span a line break: a line-wrapped or block-separated name (`patient\nJean`)
// is real PHI, and restricting the rule to one line let it through every intake/model gate.
const PATIENT_NAME = String.raw`\b(?:[Pp][Aa][Tt][Ii][Ee][Nn][Tt][Ee]?)\s+[A-ZÀ-Ý][A-Za-zÀ-ÿ'’-]+`;
const identifiers = new RegExp(PATIENT_IDENTIFIERS.join("|"), "i");
const patientName = new RegExp(PATIENT_NAME);
// Newlines, CR and tabs collapse to one space before every rule, so a name separated by a page
// boundary, CRLF or HTML block boundary is still matched.
function privacyText(value) {
  let text = String(value);
  // Decode common transport encodings before matching; this is not a de-identification proof.
  for (let round = 0; round < 3; round++) {
    const decoded = text.replace(/(?:%[0-9a-f]{2})+/gi, (part) => {
      try { return decodeURIComponent(part); } catch { return part; }
    });
    if (decoded === text) break;
    text = decoded;
  }
  return text.normalize("NFKC").replace(/[\p{Cf}\p{Cc}]/gu, (char) => /[\n\r\t]/.test(char) ? " " : "");
}
// A clinical sentence often ends a line with "… le patient" and the next line starts a section
// heading. That is prose, not a name. Only this closed, privacy-reviewed list is exempted, and only
// after a determiner plus a real line/column break; every other capitalized word stays blocked.
const PATIENT_HEADINGS = new Set([
  "suivi", "indications", "indication", "traitement", "traitements", "diagnostic", "posologie",
  "contre-indications", "contre-indication", "gastrointestinal", "gastro-intestinal", "intolérance",
  "evaluation", "évaluation", "surveillance", "prévention", "prevention", "tableau", "annexe",
  "inesss", "opq", "recommandations", "risques", "symptômes", "symptomes", "objectif", "contexte",
  "références", "references", "notes", "summary", "background", "references",
]);
const PATIENT_HEADING = /\b(?:le|la|du|de\s+la|au|aux|un|une|chez\s+le|pour\s+le|avec\s+le|the|a|for\s+the)\s+patient(?:e)?\s*(?:\r\n|\n|\r|\t| {2,})([A-ZÀ-Ý][A-Za-zÀ-ÿ'’-]+)/gi;
// A blank public form ("IDENTIFICATION DU PATIENT / Nom : / Prénom :") is a template, not a record.
// Only an empty label is exempted; a filled value keeps the whole document blocked.
const PATIENT_FORM_LABEL = /\bpatient(?:e)?\s*(?:\r\n|\n|\r|\t| {2,})(Nom|Prénom|Date\s+de\s+naissance|Adresse|Téléphone|Sexe|Âge)\s*:(?=[ \t]*(?:\r\n|\n|\r|$))/gi;
const maskLabel = (match, word) => {
  const at = match.lastIndexOf(word);
  return `${match.slice(0, at)}·${match.slice(at + word.length)}`;
};
// Masks only the allowlisted heading/label token itself, so a real name on either side is still screened.
function maskPatientHeadings(value) {
  const masked = String(value).replace(PATIENT_HEADING, (match, word) => (
    PATIENT_HEADINGS.has(word.toLowerCase()) ? maskLabel(match, word) : match
  ));
  return masked.replace(PATIENT_FORM_LABEL, maskLabel);
}
// A single heuristic matcher is shared by intake, proposal extraction and promotion.
export const INTAKE_PHI = {
  test(value) {
    const text = privacyText(value);
    if (identifiers.test(text)) return true;
    return patientName.test(privacyText(maskPatientHeadings(value)));
  },
};
const PHI = INTAKE_PHI;
// Structured scan for the one screening decision that needs match identity: a hash-bound
// layout-column geometry record. It returns offsets and SHA-256 fingerprints, never matched text.
// Geometry is evidence only; it never authorizes a screening exception.
export function phiScan(value) {
  const text = privacyText(value);
  const matches = [...text.matchAll(new RegExp(PATIENT_NAME, "g"))];
  // privacyText normalizes newline, CR and tab to spaces for matching, so the separator must be
  // classified from the original characters. Raw and normalized scans are aligned by count and
  // matched text; any drift is treated as non-pad rather than guessed.
  const raw = [...String(value).matchAll(new RegExp(PATIENT_NAME, "g"))];
  const aligned = raw.length === matches.length;
  const names = matches.map((match, index) => {
    const rawSeparator = aligned && privacyText(raw[index][0]) === match[0]
      ? raw[index][0].match(/\s+/)?.[0] || ""
      : "";
    return {
      start: match.index,
      length: match[0].length,
      // A layout column pad is 2+ literal same-line spaces. A newline, CRLF or tab separates
      // lines/fields and must never be treated as a column pad.
      separatorIsPad: /^ {2,}$/.test(rawSeparator),
      fingerprint: createHash("sha256").update(match[0]).digest("hex"),
    };
  });
  return { textSha256: createHash("sha256").update(text).digest("hex"), identifiers: [...text.matchAll(new RegExp(PATIENT_IDENTIFIERS.join("|"), "gi"))].length, names };
}

export function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

export const payloadHash = (payload) => createHash("sha256").update(JSON.stringify(payload)).digest("hex");
export function reviewedAssetName(payload) { return `reviewed-${payloadHash(payload)}`; }

export function assertPublicIds(value, file) {
  if (!value || typeof value !== "object") return;
  for (const [key, item] of Object.entries(value)) {
    if (key === "@id" || (key === "sourceDocument" && typeof item === "string")) {
      let allowed = typeof item === "string" && !/[\s\u0000-\u001f\u007f<>\\]/.test(item)
        && /^urn:[a-z0-9][a-z0-9-]*:[^/?#]+$/i.test(item);
      if (!allowed && typeof item === "string" && !/[\s\u0000-\u001f\u007f<>\\]/.test(item)) {
        try {
          const url = new URL(item);
          const host = url.hostname;
          allowed = url.protocol === "https:" && !url.username && !url.password
            && (!url.port || url.port === "443") && host.includes(".")
            && !isIP(host.replace(/^\[|\]$/g, ""))
            && !/(?:^|\.)(?:localhost|local|internal|lan|home)\.?$/i.test(host);
        } catch { /* Invalid identifiers are rejected below. */ }
      }
      if (!allowed) throw new Error(`${file}: unsafe or local URI in ${key}`);
    }
    assertPublicIds(item, file);
  }
}

function assertShareable(payload, review, file) {
  if (review.payloadHash !== payloadHash(payload)) throw new Error(`${file}: review payloadHash does not match reviewed payload`);
  if (typeof review.reviewer !== "string" || !review.reviewer.trim()) throw new Error(`${file}: explicit reviewer required`);
  for (const field of ["sourceReviewed", "clinicalReviewed", "privacyReviewed"]) {
    if (review[field] !== true) throw new Error(`${file}: ${field} must be true`);
  }
  if (review.status !== "pass") throw new Error(`${file}: review status is not pass`);
  if (review.noPhi !== true) throw new Error(`${file}: review noPhi must be true`);
  assertPublicIds(payload, file);
  const checkPrivacy = (value) => {
    if (typeof value === "string" && PHI.test(value)) throw new Error(`${file}: possible PHI in payload`);
    if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) { checkPrivacy(key); checkPrivacy(item); }
    }
  };
  checkPrivacy(payload);
  const entities = payload["@graph"];
  if (!Array.isArray(entities) || !entities.length) throw new Error(`${file}: missing @graph`);
  for (const entity of entities) {
    if (Object.hasOwn(entity, "rdf:type") || Object.hasOwn(entity, "http://www.w3.org/1999/02/22-rdf-syntax-ns#type")) {
      throw new Error(`${file}: use @type instead of reserved rdf:type`);
    }
    const types = Array.isArray(entity["@type"]) ? entity["@type"] : [entity["@type"]];
    if (!types.length || types.some((type) => typeof type !== "string" || !/^(?:pharm:|https:\/\/aipharmagent\.com\/ontology#)ClinicalCandidate$/.test(type))) {
      throw new Error(`${file}: unsupported entity @type`);
    }
    const source = typeof entity.sourceDocument === "string" ? entity.sourceDocument : entity.sourceDocument?.["@id"];
    if (typeof source !== "string" || !source.trim() || source.length > 2000 || typeof entity.sourceQuote !== "string" || !entity.sourceQuote.trim()) {
      throw new Error(`${file}: ${entity["@id"] || "entity"} is not source-backed`);
    }
    for (const [field, max] of [["claim", 4000], ["topic", 120], ["sourceQuote", 12000]]) {
      if (typeof entity[field] !== "string" || !entity[field].trim() || entity[field].length > max) {
        throw new Error(`${file}: ${field} must be a nonblank string of at most ${max} characters`);
      }
    }
    for (const field of ["effectiveDate", "endDate"]) {
      if (Object.hasOwn(entity, field) && !validDate(entity[field])) throw new Error(`${file}: ${field} must be a valid YYYY-MM-DD calendar date or omitted`);
    }
    if (entity.effectiveDate && entity.endDate && entity.endDate < entity.effectiveDate) throw new Error(`${file}: endDate must not precede effectiveDate`);
    for (const passage of parseSourceEvidence(entity) || []) {
      assertPublicIds({ sourceDocument: passage.sourceDocument }, file);
      checkPrivacy(passage);
      const passageProvenance = privacyText(passage.sourceDocument).toLowerCase();
      if (passageProvenance.startsWith('urn:aipharmagent:contribution:') || passageProvenance.startsWith('urn:aipharmagent:aqpp-msss-2025:')
        || /^urn:[^?#]*(?:conversation|chat|patient|clinical-record|medical-record)(?::|$)/.test(passageProvenance)) throw new Error(`${file}: sourceEvidence requires independently eligible public source evidence`);
    }
    const provenance = privacyText(source).toLowerCase();
    if (provenance.startsWith("urn:aipharmagent:contribution:")) throw new Error(`${file}: professional contributions require independently corroborated source evidence before promotion`);
    if (provenance.startsWith("urn:aipharmagent:aqpp-msss-2025:")) throw new Error(`${file}: secondary AQPP slides require primary-source corroboration and reuse-rights review before promotion`);
    if (/^urn:[^?#]*(?:conversation|chat|patient|clinical-record|medical-record)(?::|$)/.test(provenance)) throw new Error(`${file}: private conversation or patient record is not public source evidence`);
    if (entity.needsHumanReview !== false || entity.reviewStatus !== "reviewed") {
      throw new Error(`${file}: ${entity["@id"] || "entity"} still needs review`);
    }
  }
  return entities.flatMap(triplesForEntity);
}

async function reviewedDrops() {
  const entries = await fs.readdir(inbox, { withFileTypes: true });
  const drops = [];
  for (const entry of entries.filter((item) => item.isDirectory())) {
    if (slugArg && entry.name !== slugArg) continue;
    const reviewPath = path.join(inbox, entry.name, `${entry.name}.review.json`);
    const jsonldPath = path.join(inbox, entry.name, `${entry.name}.jsonld`);
    try {
      const review = JSON.parse(await fs.readFile(reviewPath, "utf8"));
      const payload = JSON.parse(await fs.readFile(jsonldPath, "utf8"));
      drops.push({ slug: slug(entry.name), file: jsonldPath, review, payload });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  if (slugArg && !drops.length) throw new Error(`No reviewed drop for ${slugArg}`);
  return drops;
}

export async function promoteDrop(drop, { request = dkgRequest } = {}) {
  // Always recheck approvals, even when a previous promotion receipt exists.
  const quads = assertShareable(drop.payload, drop.review, drop.slug);
  const hash = payloadHash(drop.payload);
  const assetName = reviewedAssetName(drop.payload);
  const receiptPath = path.join(path.dirname(drop.file), "promotion.receipt.json");
  try {
    const receipt = JSON.parse(await fs.readFile(receiptPath, "utf8"));
    if (receipt.payloadHash === hash && receipt.assetName === assetName
      && receipt.contextGraphId === GRAPH_ID && receipt.triples === quads.length
      && typeof receipt.reviewer === "string" && receipt.reviewer.trim()
      && typeof receipt.sharedAt === "string" && Number.isFinite(Date.parse(receipt.sharedAt))) {
      return { ...receipt, reused: true };
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  await ensureGraph(request);
  await request("POST", "/api/knowledge-assets", { contextGraphId: GRAPH_ID, name: assetName });
  for (const part of chunk(quads, 400)) {
    await request("POST", `/api/knowledge-assets/${assetName}/wm/write`, { contextGraphId: GRAPH_ID, quads: part });
  }
  await request("POST", `/api/knowledge-assets/${assetName}/swm/share`, {
    contextGraphId: GRAPH_ID,
    entities: "all",
    skipSeal: false,
  });
  const receipt = {
    payloadHash: hash,
    assetName,
    reviewer: drop.review.reviewer,
    sharedAt: new Date().toISOString(),
    triples: quads.length,
    contextGraphId: GRAPH_ID,
  };
  const temporary = `${receiptPath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    await fs.rename(temporary, receiptPath);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return { ...receipt, reused: false };
}

async function main() {
  const drops = await reviewedDrops();
  const ready = [];
  for (const drop of drops) {
    const quads = assertShareable(drop.payload, drop.review, drop.slug);
    ready.push({ ...drop, slug: reviewedAssetName(drop.payload), quads });
  }
  if (dryRun) {
    console.log(JSON.stringify({
      contextGraphId: GRAPH_ID,
      share: ready.map((drop) => ({ slug: drop.slug, triples: drop.quads.length })),
    }, null, 2));
    return;
  }
  if (!ready.length) {
    console.log(JSON.stringify({ contextGraphId: GRAPH_ID, share: [] }));
    return;
  }
  for (const drop of ready) {
    const receipt = await promoteDrop(drop);
    console.log(`${receipt.assetName}: ${receipt.reused ? "already shared" : "shared"} ${receipt.triples} triples`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  });
}

export { assertShareable, PHI };
