import { INTAKE_PHI } from "./scripts/curate.mjs";

const SUBJECT = String.raw`(?:\?[A-Za-z][\w]*|<https://aipharmagent\.com/ka/[A-Za-z0-9._~/-]+>)`;
const PREDICATE = String.raw`<(?:https://aipharmagent\.com/ontology#[A-Za-z][\w]*|http://www\.w3\.org/1999/02/22-rdf-syntax-ns#type|http://www\.w3\.org/2000/01/rdf-schema#label)>`;
const OBJECT = String.raw`(?:\?[A-Za-z][\w]*|<https://aipharmagent\.com/(?:ka|ontology#)[A-Za-z0-9._~/-]+>|"[^"\\\n]{0,200}")`;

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
