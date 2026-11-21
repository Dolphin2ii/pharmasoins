#!/usr/bin/env node
import fs from "node:fs";
import { timingSafeEqual } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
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

const PORT = Number(process.env.AIPHARM_MCP_PORT || 27133);
const HOST = process.env.AIPHARM_MCP_HOST || "172.18.0.1";
const PUBLIC_URL = (process.env.AIPHARM_MCP_PUBLIC_URL || "https://pharmasoins.ca").replace(/\/$/, "");
const READER_TOKEN = (process.env.AIPHARM_READER_TOKEN || "").trim();
const OWNER_TOKEN = (process.env.AIPHARM_OWNER_TOKEN || "").trim();
const ALLOWED_HOSTS = (process.env.AIPHARM_ALLOWED_HOSTS || "127.0.0.1,localhost,pharmasoins.ca,www.pharmasoins.ca,mcp.pharmasoins.ca,aipharmagent.com,www.aipharmagent.com")
  .split(",").map((host) => host.trim()).filter(Boolean);
if (HOST && !ALLOWED_HOSTS.includes(HOST)) ALLOWED_HOSTS.push(HOST);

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

function takeSlot() {
  const now = Date.now();
  const key = authStore.getStore()?.token || "anon";
  const prev = buckets.get(key);
  const next = !prev || prev.until <= now ? { count: 0, until: now + 60000 } : prev;
  // 60 read calls per token per minute keeps a multi-step verification chain (graph_info, several
  // search_evidence and get_evidence calls) inside one window while the concurrency cap below stays.
  if (next.count >= 60 || active >= 4) throw new Error("Query capacity exceeded; retry later");
  next.count += 1;
  buckets.set(key, next);
  active += 1;
  if (buckets.size > 1000) {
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

function mountTools(server, owner = false) {
  const read = async (operation) => {
    const release = takeSlot();
    try { return json({ contextGraphId: GRAPH_ID, view: "shared-working-memory", evidence: await operation(), warning: "Source-backed SWM evidence may be automatically curated; not human verified. Review statuses remain distinct and retrieval does not certify clinical correctness. A pharmacist must verify clinical applicability and proposed patient-specific actions at use time. Missing evidence is not permission to act or bill; verify current official authority." }); }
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
    access: owner ? "owner-staging" : "reader",
    view: "shared-working-memory",
    mcp: `${PUBLIC_URL}/mcp`,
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
  if (OWNER_TOKEN && sameToken(READER_TOKEN, OWNER_TOKEN)) throw new Error("Reader and owner tokens must be different");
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
    res.json({ ok: true, contextGraphId: GRAPH_ID, readerConfigured: Boolean(READER_TOKEN) });
  });
  app.all("/mcp", async (req, res) => {
    const token = bearer(req);
    const owner = sameToken(token, OWNER_TOKEN);
    if (!sameToken(token) && !owner) {
      res.status(401).json({ error: "reader token required" });
      return;
    }
    const server = new McpServer({ name: "aipharmagent", version: "0.1.0" });
    mountTools(server, owner);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await authStore.run({ token }, () => transport.handleRequest(req, res, req.body));
    } catch (error) {
      if (!res.headersSent) res.status(500).json({ error: error.message || "mcp failed" });
    }
  });
  return app;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  if (!READER_TOKEN) {
    console.error("Set AIPHARM_READER_TOKEN");
    process.exit(1);
  }
  const app = createApp();
  app.listen(PORT, HOST, () => console.log(`aipharmagent mcp ${HOST}:${PORT} graph ${GRAPH_ID}`));
}

export { createApp, mountTools, sameToken };
