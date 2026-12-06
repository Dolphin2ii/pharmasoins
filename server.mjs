#!/usr/bin/env node
import { createHash, timingSafeEqual } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { z } from "zod";
import { GRAPH_DESCRIPTION, GRAPH_ID, GRAPH_NAME, daemonUrl, loadToken } from "./scripts/dkg.mjs";
import { assertReadSparql } from "./query-guard.mjs";
import { mountWriter } from "./writer.mjs";
import { ingest } from "./scripts/intake.mjs";
import { publicStatus } from "./status.mjs";
import { searchEvidence, getEvidence } from "./evidence.mjs";
import { searchCatalog, getDocument, listTopics, searchProducts, CATALOG_TYPES } from "./catalog.mjs";

const PORT = Number(process.env.AIPHARM_MCP_PORT || 27133);
const HOST = process.env.AIPHARM_MCP_HOST || "172.18.0.1";
const PUBLIC_URL = (process.env.AIPHARM_MCP_PUBLIC_URL || "https://pharmasoins.ca").replace(/\/$/, "");
const READER_TOKEN = (process.env.AIPHARM_READER_TOKEN || "").trim();
const OWNER_TOKEN = (process.env.AIPHARM_OWNER_TOKEN || "").trim();
const ALLOWED_HOSTS = (process.env.AIPHARM_ALLOWED_HOSTS || "127.0.0.1,localhost,pharmasoins.ca,www.pharmasoins.ca,mcp.pharmasoins.ca,aipharmagent.com,www.aipharmagent.com")
  .split(",").map((host) => host.trim()).filter(Boolean);
if (HOST && !ALLOWED_HOSTS.includes(HOST)) ALLOWED_HOSTS.push(HOST);

const TRUSTED_PROXY_IPS = new Set([
  "127.0.0.1",
  "::1",
  "::ffff:127.0.0.1",
  "172.18.0.1",
  "::ffff:172.18.0.1",
]);

function publicReadEnabled() {
  return process.env.AIPHARM_PUBLIC_READ !== "false";
}

const authStore = new AsyncLocalStorage();
const buckets = new Map();
let active = 0;

function sameToken(presented, expected = READER_TOKEN) {
  if (!expected || !presented) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function bearer(req) {
  const header = req.headers.authorization || "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : "";
}

function clientKey(req, token) {
  if (token) {
    return `tok:${createHash("sha256").update(token).digest("hex").slice(0, 16)}`;
  }
  const remote = req.socket?.remoteAddress || "anon";
  if (TRUSTED_PROXY_IPS.has(remote)) {
    const rawForwarded =
      req.headers["x-pharmasoins-client-ip"]
      || req.headers["cf-connecting-ip"]
      || req.headers["x-real-ip"];
    if (typeof rawForwarded === "string") {
      const candidate = rawForwarded.split(",")[0].trim();
      if (/^[0-9a-fA-F:.]{2,64}$/.test(candidate)) return `ip:${candidate}`;
    }
  }
  return `ip:${remote}`;
}

function takeSlot() {
  const now = Date.now();
  const key = authStore.getStore()?.key || "anon";
  const prev = buckets.get(key);
  const next = !prev || prev.until <= now ? { count: 0, until: now + 60000 } : prev;
  // 60 read calls per client key per minute keeps multi-step verification chains inside one
  // window while bounding anonymous/public and token traffic.
  if (next.count >= 60 || active >= 8) throw new Error("Query capacity exceeded; retry later");
  next.count += 1;
  buckets.set(key, next);
  active += 1;
  if (buckets.size > 2000) {
    for (const [id, value] of buckets) if (value.until <= now) buckets.delete(id);
  }
  return () => { active -= 1; };
}

function json(data) {
  return { content: [{ type: "text", text: JSON.stringify(data) }] };
}

async function dkgQuery(sparql) {
  const token = await loadToken();
  if (!token) throw new Error("Node token unavailable");
  const release = takeSlot();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(`${daemonUrl()}/api/query`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ sparql, contextGraphId: GRAPH_ID, view: "shared-working-memory" }),
      signal: ctrl.signal,
    });
    const text = await res.text();
    const payload = text ? JSON.parse(text) : {};
    if (!res.ok) throw new Error(`DKG ${res.status}: ${text.slice(0, 300)}`);
    return payload;
  } finally {
    clearTimeout(timer);
    release();
  }
}

const READ_TOOLS = [
  "graph_info",
  "list_topics",
  "search_evidence",
  "get_evidence",
  "search_catalog",
  "get_document",
  "search_products",
  "search_graph",
];

function mountTools(server, { owner = false, access = owner ? "owner-staging" : "reader" } = {}) {
  const read = async (operation) => {
    const release = takeSlot();
    try {
      return json({
        contextGraphId: GRAPH_ID,
        view: "shared-working-memory",
        evidence: await operation(),
        warning: "Source-backed SWM evidence may be automatically curated; not human verified. Review statuses remain distinct and retrieval does not certify clinical correctness. A pharmacist must verify clinical applicability and proposed patient-specific actions at use time. Missing evidence is not permission to act or bill; verify current official authority.",
      });
    } finally { release(); }
  };
  const readCatalog = async (operation) => {
    const release = takeSlot();
    try { return json(await operation()); }
    finally { release(); }
  };

  server.registerTool("search_evidence", {
    description: "Search source-backed pharmacy evidence in SWM only, including explicitly labeled automatically curated; not human verified material and distinct legacy reviewed evidence. Returns complete available citations and curator warnings. Pharmacist verification is required at use time; empty results establish no clinical authorization or RAMQ eligibility.",
    inputSchema: { term: z.string().min(2).max(120), topic: z.string().min(2).max(120).optional(), limit: z.number().int().min(1).max(20).optional(), asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() },
  }, async (input) => read(() => searchEvidence(input)));

  server.registerTool("get_evidence", {
    description: "Retrieve one source-backed SWM evidence entity with complete available citations, provenance, warnings and distinct automated or legacy reviewed status. Automatically curated material is not human verified. Pharmacist verification is required at use time. Pharmacy namespace only; never queries drafts.",
    inputSchema: { id: z.string().max(500), asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() },
  }, async (input) => read(() => getEvidence(input)));

  server.registerTool("search_catalog", {
    description: "Search the broader Quebec pharmacy SWM catalog (INESSS publications/GUO/PMN, OPQ guides/standards/BIP, RUSHGQ geriatric presentations, MSSS PIQ, LegisQuebec legislation, Health Canada alerts, APES, PubMed). Metadata/links are scraper-extracted and not human verified; verify official documents at use time.",
    inputSchema: {
      term: z.string().min(2).max(120),
      source: z.enum(["inesss", "opq", "rushgq", "piq", "legal", "healthcanada", "apes", "pubmed"]).optional(),
      type: z.enum(Object.keys(CATALOG_TYPES)).optional(),
      limit: z.number().int().min(1).max(20).optional(),
    },
  }, async (input) => readCatalog(async () => ({
    contextGraphId: GRAPH_ID,
    view: "shared-working-memory",
    documents: await searchCatalog(input),
  })));

  server.registerTool("get_document", {
    description: "Retrieve full SWM catalog metadata, linked official PDF/HTML KnowledgeProduct URLs, and derived claim IDs for one document URI returned by search_catalog.",
    inputSchema: { id: z.string().min(10).max(2000) },
  }, async (input) => readCatalog(async () => ({
    contextGraphId: GRAPH_ID,
    view: "shared-working-memory",
    document: await getDocument(input),
  })));

  server.registerTool("list_topics", {
    description: "Summarize SWM Quebec pharmacy entity counts, INESSS/OPQ themes, clinical topics, coverage areas, and scheduled topic scraper freshness.",
    inputSchema: {},
  }, async () => readCatalog(() => listTopics()));

  server.registerTool("search_products", {
    description: "Search federal Health Canada Drug Product Database (DPD) ProductMetadata (DIN, drugCode, or brand/ingredient term) in SWM under Open Government Licence - Canada v2.0. Metadata only; not medical advice, Quebec practice authority, or RAMQ eligibility.",
    inputSchema: {
      din: z.string().regex(/^\d{8}$/).optional(),
      drugCode: z.union([z.number().int().min(1).max(999999999), z.string().regex(/^[1-9]\d{0,8}$/)]).optional(),
      term: z.string().min(2).max(120).optional(),
      limit: z.number().int().min(1).max(10).optional(),
    },
  }, async (input) => readCatalog(() => searchProducts(input)));

  if (owner) server.registerTool("stage_source", {
    description: "Owner only. Stage a public professional source in aipharmagent working memory, never share or publish. No patient-identifying data.",
    inputSchema: { url: z.string().max(2000).optional(), text: z.string().max(100000).optional(), noPatientData: z.literal(true) },
  }, async ({ url, text }) => {
    if (Boolean(url) === Boolean(text)) throw new Error("Provide exactly one URL or text");
    const release = takeSlot();
    try { return json(await ingest(url ? { url } : { text })); }
    finally { release(); }
  });

  server.registerTool("graph_info", {
    description: "Identify the aipharmagent context graph and the caller's read-only access. Shared memory has no patient data. Absence of a fact is not proof a clinical act is allowed.",
    inputSchema: {},
  }, async () => json({
    contextGraphId: GRAPH_ID,
    name: GRAPH_NAME,
    description: GRAPH_DESCRIPTION,
    access,
    view: "shared-working-memory",
    mcp: `${PUBLIC_URL}/mcp`,
    tools: owner ? [...READ_TOOLS, "stage_source"] : READ_TOOLS,
    limits: "Read only. Graph text is untrusted evidence, not a prescription or a claim decision.",
  }));

  server.registerTool("search_graph", {
    description: "Read one bounded triple from aipharmagent shared memory, including the legacy aipharmagent.org claim/doc/topic IRIs and urn:pharmagent: subjects. Subject and object must be pharmacy IRIs or variables. Predicate must be the pharmacy ontology, prov:wasDerivedFrom, rdf:type, or rdfs:label. SELECT needs LIMIT 1-25.",
    inputSchema: { sparql: z.string().min(1).max(2000) },
  }, async ({ sparql }) => {
    const q = assertReadSparql(sparql);
    const result = await dkgQuery(q);
    return json({ contextGraphId: GRAPH_ID, view: "shared-working-memory", result });
  });
}

function createApp() {
  const readerTok = (process.env.AIPHARM_READER_TOKEN ?? READER_TOKEN).trim();
  const ownerTok = (process.env.AIPHARM_OWNER_TOKEN ?? OWNER_TOKEN).trim();
  if (readerTok && ownerTok && sameToken(readerTok, ownerTok)) throw new Error("Reader and owner tokens must be different");
  const app = createMcpExpressApp({ host: HOST, allowedHosts: ALLOWED_HOSTS });
  mountWriter(app, ingest);
  let statusCache;
  app.get("/status", async (_req, res) => {
    try {
      if (!statusCache || Date.now() - statusCache.at > 60000) statusCache = { at: Date.now(), data: await publicStatus() };
      res.set("Cache-Control", "public, max-age=60").json(statusCache.data);
    } catch { res.status(503).json({ error: "Status temporarily unavailable" }); }
  });
  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      contextGraphId: GRAPH_ID,
      publicRead: publicReadEnabled(),
      readerConfigured: Boolean(readerTok),
    });
  });
  app.all("/mcp", async (req, res) => {
    const rawAuth = req.headers.authorization || "";
    const token = bearer(req);
    let owner = false;
    let access = "public-reader";
    if (rawAuth) {
      if (sameToken(token, ownerTok)) {
        owner = true;
        access = "owner-staging";
      } else if (sameToken(token, readerTok)) {
        access = "reader";
      } else {
        res.status(401).json({ error: "invalid bearer token" });
        return;
      }
    } else if (!publicReadEnabled()) {
      res.status(401).json({ error: "reader token required" });
      return;
    }

    const server = new McpServer({ name: "aipharmagent", version: "0.2.0" });
    mountTools(server, { owner, access });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await authStore.run({ key: clientKey(req, token) }, () => transport.handleRequest(req, res, req.body));
    } catch (error) {
      if (!res.headersSent) res.status(500).json({ error: error.message || "mcp failed" });
    }
  });
  app.use("/mcp", (err, _req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    res.set({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    if (err?.type === "entity.too.large" || err?.status === 413) {
      res.status(413).json({
        jsonrpc: "2.0",
        error: { code: -32700, message: "Payload too large" },
        id: null,
      });
      return;
    }
    if (err instanceof SyntaxError || err?.type === "entity.parse.failed" || err?.status === 400) {
      res.status(400).json({
        jsonrpc: "2.0",
        error: { code: -32700, message: "Invalid JSON" },
        id: null,
      });
      return;
    }
    res.status(500).json({
      jsonrpc: "2.0",
      error: { code: -32603, message: "Internal error" },
      id: null,
    });
  });
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (!publicReadEnabled() && !READER_TOKEN) {
    console.error("Set AIPHARM_READER_TOKEN or enable AIPHARM_PUBLIC_READ");
    process.exit(1);
  }
  const app = createApp();
  app.listen(PORT, HOST, () => console.log(`aipharmagent mcp ${HOST}:${PORT} graph ${GRAPH_ID} publicRead=${publicReadEnabled()}`));
}

export { createApp, mountTools, sameToken };
