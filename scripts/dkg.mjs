export const GRAPH_ID = "aipharmagent";
export const LEGACY_GRAPH_ID = GRAPH_ID;
if (process.env.AIPHARM_GRAPH_ID && process.env.AIPHARM_GRAPH_ID !== GRAPH_ID) {
  throw new Error("AIPHARM_GRAPH_ID cannot retarget this connector");
}
export const GRAPH_NAME = "AI PharmAgent";
export const GRAPH_DESCRIPTION = "De-identified Quebec pharmacy knowledge: clinical acts, claim eligibility, guidelines, and follow-up. No patient data.";

export const PHARMASOINS_GRAPH_ID_DEFAULT = "0xE1c9E8C85fBA8FE36cb448dD94662e338D4E7155/pharmasoins-curated";
export const PRIMARY_GRAPH_SLUG = "pharmasoins";
export const PRIMARY_GRAPH_ID = PHARMASOINS_GRAPH_ID_DEFAULT;
export const PRIMARY_GRAPH_NAME = "Pharmasoins";
export const PRIMARY_GRAPH_DESCRIPTION =
  "De-identified Quebec pharmacy knowledge graph: clinical protocols (PL 67, chronic care, PL 41/31), bilingual reference catalog, and Health Canada DPD product metadata. No patient data.";
const PHARMASOINS_GRAPH_RE = /^(?:0x[a-fA-F0-9]{40}\/)?pharmasoins(?:-curated)?$/;

export function pharmasoinsGraphId(env = process.env) {
  const raw = typeof env?.PHARMASOINS_DKG_GRAPH_ID === "string"
    ? env.PHARMASOINS_DKG_GRAPH_ID.trim()
    : "";
  if (!raw || raw === "pharmasoins" || raw === "pharmasoins-curated") return PHARMASOINS_GRAPH_ID_DEFAULT;
  if (!PHARMASOINS_GRAPH_RE.test(raw)) {
    throw new Error("PHARMASOINS_DKG_GRAPH_ID must target the pharmasoins context graph");
  }
  return raw;
}

export function daemonUrl() {
  return (process.env.DKG_API_URL || "http://127.0.0.1:9200").replace(/\/$/, "");
}

export async function loadToken() {
  // Explicit pharmacy-scoped credentials only. Never borrow a generic daemon token file.
  if (process.env.DKG_API_TOKEN?.trim()) return process.env.DKG_API_TOKEN.trim();
  if (process.env.DKG_AUTH_TOKEN?.trim()) return process.env.DKG_AUTH_TOKEN.trim();
  return "";
}

export async function dkgRequest(method, route, body, { token, timeoutMs = 60000 } = {}) {
  const auth = token || await loadToken();
  if (!auth) throw new Error("Set DKG_API_TOKEN or DKG_AUTH_TOKEN");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const response = await fetch(`${daemonUrl()}${route}`, {
      method,
      headers: { authorization: `Bearer ${auth}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const text = await response.text();
    const payload = text ? JSON.parse(text) : {};
    const benign = response.status === 409 && /context graph|sub-?graph/i.test(text) && /exists|already|duplicate/i.test(text);
    if (!response.ok && !benign) throw new Error(`${route} ${response.status}: ${text.slice(0, 400)}`);
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

export async function ensureGraph(request = dkgRequest) {
  await request("POST", "/api/context-graph/create", {
    id: GRAPH_ID,
    name: GRAPH_NAME,
    description: GRAPH_DESCRIPTION,
    accessPolicy: 0,
    register: false,
    publishPolicy: 0,
  });
}

export function slug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "asset";
}

const PREDICATE = /^[A-Za-z][\w.-]*:[A-Za-z][\w.-]*$|^https?:\/\/[^\s<>]+$/;

export function triplesForEntity(entity) {
  if (!entity?.["@id"] || !entity?.["@type"]) throw new Error("Entity missing @id or @type");
  const subject = rewritePharmacyId(entity["@id"]);
  const types = Array.isArray(entity["@type"]) ? entity["@type"] : [entity["@type"]];
  const triples = types.map((type) => ({
    subject,
    predicate: "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
    object: type.startsWith("pharm:") ? `https://aipharmagent.com/ontology#${type.slice(6)}` : rewritePharmacyId(type),
  }));
  for (const [key, value] of Object.entries(entity)) {
    if (key.startsWith("@")) continue;
    if (!PREDICATE.test(key) && key.includes(":")) throw new Error(`Bad predicate ${key}`);
    const predicate = key.includes(":") || key.startsWith("http") ? key : `https://aipharmagent.com/ontology#${key}`;
    const values = Array.isArray(value) ? value : [value];
    for (const item of values) {
      if (item && typeof item === "object") {
        if (!item["@id"]) throw new Error(`${subject} ${key} object has no @id`);
        triples.push({ subject, predicate, object: rewritePharmacyId(item["@id"]) });
      } else if (typeof item === "boolean" || typeof item === "number") {
        triples.push({ subject, predicate, object: JSON.stringify(String(item)) });
      } else {
        triples.push({ subject, predicate, object: JSON.stringify(String(item ?? "")) });
      }
    }
  }
  return triples;
}

export function rewritePharmacyId(value) {
  const text = String(value || "");
  if (text.startsWith("urn:pharmagent:")) return `https://aipharmagent.com/ka/${text.slice("urn:pharmagent:".length)}`;
  return text;
}

export function chunk(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
