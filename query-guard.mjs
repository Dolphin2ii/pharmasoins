import { INTAKE_PHI } from "./scripts/curate.mjs";

// One read-only triple pattern over the pharmacy graphs. Both SWM schemas are inspectable: the curated
// `aipharmagent.com` namespace, the `pharmasoins.ca` clinical protocol graph, and legacy `aipharmagent.org`
// claims, which stay read-only here. Writes, GRAPH, SERVICE and multiple patterns remain refused.
const IRI = String.raw`(?:https:\/\/aipharmagent\.(?:com\/(?:ka|ontology#)|org\/(?:claim|doc|concept|topic|onto#))|https:\/\/pharmasoins\.ca\/(?:ka|ontology#))[A-Za-z0-9._~/#-]*`;
const URN = String.raw`urn:pharmagent:[A-Za-z0-9._~:-]+`;
const SUBJECT = String.raw`(?:\?[A-Za-z][\w]*|<(?:${IRI}|${URN})>)`;
const PREDICATE = String.raw`<(?:https://aipharmagent\.(?:com|org)\/onto(?:logy)?#[A-Za-z][\w]*|https://pharmasoins\.ca/ontology#[A-Za-z][\w]*|https?://www\.w3\.org/ns/prov#(?:wasDerivedFrom|hadPrimarySource)|http://www\.w3\.org/1999/02/22-rdf-syntax-ns#type|http://www\.w3\.org/2000/01/rdf-schema#label|http://purl\.org/dc/elements/1\.1/title|http://purl\.org/dc/terms/(?:title|description|identifier|date))>`;
const OBJECT = String.raw`(?:\?[A-Za-z][\w]*|<(?:${IRI}|${URN})>|"[^"\\\n]{0,200}")`;

const PATTERN = new RegExp(
  `^(SELECT\\s+(?:\\?[A-Za-z][\\w]*\\s+){1,3}WHERE\\s*\\{|ASK\\s*\\{)\\s*${SUBJECT}\\s+${PREDICATE}\\s+${OBJECT}\\s*\\.?\\s*\\}\\s*(?:LIMIT\\s+(\\d{1,3}))?$`,
  "i",
);

export function assertReadSparql(sparql) {
  const s = String(sparql || "").trim().replace(/\s+/g, " ");
  if (!s || s.length > 2000) throw new Error("SPARQL missing or exceeds 2000 characters");
  if (INTAKE_PHI.test(s)) throw new Error("Patient-identifying information is not accepted in graph queries");
  const match = PATTERN.exec(s);
  if (!match) throw new Error("Only one pharmacy triple pattern is allowed");
  if (/^SELECT/i.test(match[1])) {
    const limit = Number(match[2]);
    if (!limit || limit > 25) throw new Error("SELECT requires LIMIT between 1 and 25");
  }
  return s;
}
