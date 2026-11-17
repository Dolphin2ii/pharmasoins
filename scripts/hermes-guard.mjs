#!/usr/bin/env node
import http from 'node:http';
import { randomBytes } from 'node:crypto';

// Executable boundary for one Hermes document run. The agent holds only an ephemeral token and a
// loopback URL pointing here; this process holds the real daemon token. Prompt wording is not
// enforcement, so every decision is made on the request itself, and the upstream request is
// REBUILT from strictly validated fields: nothing the child sends is forwarded as-is. That matters
// because the installed daemon's create route seals by default when quads are present
// (knowledge-assets.js:671 `shouldFinalize = hasQuads && finalize !== false`) and will chain-publish
// on `alsoPublishVm` (knowledge-assets.js:852). Neither can be requested through this process.
export const GRAPH_ID = 'aipharmagent';
export const RECORD_PREFIX = 'urn:aipharmagent:hermes:';
export const RECORD_PREDICATES = Object.freeze([
  `${RECORD_PREFIX}sourceSha256`,
  `${RECORD_PREFIX}mediaType`,
  `${RECORD_PREFIX}pageCount`,
  `${RECORD_PREFIX}promptVersion`,
  `${RECORD_PREFIX}excerpt`,
]);
const PREDICATES = new Set(RECORD_PREDICATES);
const MAX_BODY = 256 * 1024;
const MAX_QUADS = 64;
const MAX_TERM = 4096;
const MAX_REFUSALS = 200;
const UPSTREAM_TIMEOUT_MS = 20000;
const ALWAYS_BLOCKED = [
  /^\/api\/hermes-channel\//,
  /^\/api\/context-graph\//,
  /^\/api\/assertion\//,
  /^\/api\/openclaw-channel\//,
  /^\/api\/prime-agent-channel\//,
  /^\/api\/knowledge-assets\/import-artifact\//,
  /^\/api\/knowledge-assets\/semantic-enrichment\//,
];

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('Request too large'), { code: 'too-large' })); req.destroy(); return; }
      parts.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// Unknown or extra request fields are refused rather than dropped: a silent drop would let a caller
// believe a share/publish/finalize option had been applied.
function unexpectedField(body, allowed) {
  if (!isPlainObject(body)) return 'invalid-body';
  for (const key of Object.keys(body)) if (!allowed.includes(key)) return `unexpected-field:${key}`;
  return null;
}

// The record the ingestion contract writes: one pinned subject, the five known predicates, no
// duplicates. Anything else is refused before the daemon is contacted.
export function normalizeQuads(rawQuads, { subject } = {}) {
  if (!Array.isArray(rawQuads) || rawQuads.length === 0 || rawQuads.length > MAX_QUADS) return { error: 'invalid-quads' };
  const quads = [];
  const seen = new Set();
  for (const raw of rawQuads) {
    if (!isPlainObject(raw)) return { error: 'invalid-quad' };
    for (const key of Object.keys(raw)) if (!['subject', 'predicate', 'object'].includes(key)) return { error: `invalid-quad-field:${key}` };
    const { subject: s, predicate: p, object: o } = raw;
    if (typeof s !== 'string' || typeof p !== 'string' || typeof o !== 'string') return { error: 'invalid-quad-term' };
    if (!subject || s !== subject) return { error: 'subject-mismatch' };
    if (!PREDICATES.has(p)) return { error: 'predicate-mismatch' };
    if (!o || o.length > MAX_TERM || o.includes('\u0000')) return { error: 'invalid-quad-object' };
    const identity = `${p}\n${o}`;
    if (seen.has(identity)) return { error: 'duplicate-quad' };
    seen.add(identity);
    quads.push({ subject: s, predicate: p, object: o });
  }
  return { quads };
}

// N-Triples literal decoding for the object terms the plugin emits (`_quote_literal`).
export function unquote(value) {
  const text = String(value ?? '');
  if (!text.startsWith('"')) return text;
  const inner = text.slice(1, text.endsWith('"') && !text.endsWith('\\"') ? -1 : undefined);
  return inner.replace(/\\(u[0-9A-Fa-f]{4}|.)/g, (match, escape) => {
    if (escape.length === 5 && escape[0] === 'u') return String.fromCharCode(parseInt(escape.slice(1), 16));
    switch (escape) {
      case 'n': return '\n';
      case 't': return '\t';
      case 'r': return '\r';
      case 'b': return '\b';
      case 'f': return '\f';
      default: return escape;
    }
  });
}

export function decide({ method, pathname, search, body }, { kaName, subject, graphId = GRAPH_ID } = {}) {
  if (ALWAYS_BLOCKED.some((pattern) => pattern.test(pathname))) return { code: 'blocked-route' };
  const segments = pathname.split('/').filter(Boolean).map((part) => { try { return decodeURIComponent(part); } catch { return part; } });
  // No arbitrary SPARQL route: the record readback is all the ingestion contract needs, and removing
  // it eliminates every alternate view/sub-graph/agent lane the daemon would honour on a query.
  if (segments[0] !== 'api' || segments[1] !== 'knowledge-assets') return { code: 'blocked-route' };
  // One asset name and one subject per run: an agent processing a document must not be able to
  // touch another draft, a validated intake asset, or any other graph/name/subject.
  if (method === 'POST' && segments.length === 2) {
    const bad = unexpectedField(body, ['contextGraphId', 'name', 'quads']);
    if (bad) return { code: bad };
    if (body.name !== kaName) return { code: 'name-mismatch' };
    if (body.contextGraphId !== graphId) return { code: 'graph-mismatch' };
    const normalized = normalizeQuads(body.quads, { subject });
    if (normalized.error) return { code: normalized.error };
    // Forced, not forwarded: an unsealed draft that is never shared or chain-published.
    return { code: 'create', path: '/api/knowledge-assets', forward: { contextGraphId: graphId, name: kaName, quads: normalized.quads, alsoShareSwm: false, finalize: false } };
  }
  if (!kaName || segments[2] !== kaName) return { code: 'name-mismatch' };
  if (method === 'POST' && segments.length === 5 && segments[3] === 'wm' && segments[4] === 'write') {
    const bad = unexpectedField(body, ['contextGraphId', 'quads']);
    if (bad) return { code: bad };
    if (body.contextGraphId !== graphId) return { code: 'graph-mismatch' };
    const normalized = normalizeQuads(body.quads, { subject });
    if (normalized.error) return { code: normalized.error };
    return { code: 'write', path: `/api/knowledge-assets/${encodeURIComponent(kaName)}/wm/write`, forward: { contextGraphId: graphId, quads: normalized.quads } };
  }
  if (method === 'GET' && ((segments.length >= 4 && segments[3] === 'wm') || segments.length === 3)) {
    // The upstream URI is rebuilt from the single canonical parameter. `agentAddress`, `subGraphName`,
    // repeated keys, unknown keys and encoded variants are refused, so no other storage lane can be
    // selected with the real node token.
    const query = canonicalQuery(search, graphId);
    if (query.error) return { code: query.error };
    const collection = segments.length === 3 ? 'metadata' : 'quads';
    return { code: 'read', path: `/api/knowledge-assets/${encodeURIComponent(kaName)}${collection === 'quads' ? '/wm/quads' : ''}`, query: query.value };
  }
  return { code: 'blocked-route' };
}

export function canonicalQuery(search, graphId = GRAPH_ID) {
  const params = new URLSearchParams(search);
  let graph = null;
  for (const [key, value] of params) {
    if (key !== 'contextGraphId') return { error: `query-param-refused:${key.slice(0, 40)}` };
    if (graph !== null) return { error: 'query-param-duplicate' };
    graph = value;
  }
  if (graph === null) return { error: 'query-param-missing' };
  if (graph !== graphId) return { error: 'graph-mismatch' };
  return { value: `?contextGraphId=${encodeURIComponent(graphId)}` };
}

export async function startGuard({
  upstream,
  token,
  kaName,
  subject,
  graphId = GRAPH_ID,
  fetchImpl = fetch,
  upstreamTimeoutMs = UPSTREAM_TIMEOUT_MS,
} = {}) {
  if (!upstream || !token || !kaName || !subject) throw new Error('Guard needs upstream, token, kaName and subject');
  const expected = `Bearer ${randomBytes(24).toString('hex')}`;
  const refusals = [];
  const note = (entry) => { if (refusals.length < MAX_REFUSALS) refusals.push(entry); };
  const server = http.createServer(async (req, res) => {
    let pathname = '/';
    let search = '';
    let body;
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      pathname = url.pathname;
      search = url.search;
    } catch { /* malformed URL: refused below */ }
    const deny = (code, status = 403) => {
      // Only method, path, reason and the requested asset name are kept: never a body or source text.
      const detail = typeof body?.name === 'string' ? body.name.slice(0, 80) : undefined;
      note({ method: req.method, pathname, code, ...(detail ? { name: detail } : {}) });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Blocked by the aipharmagent Hermes guard', code }));
    };
    // The provider's own reachability probes are unauthenticated and read-only. Forwarding them keeps
    // the DKG tool table loaded; refusing them makes Hermes start in offline mode and do nothing.
    const probe = req.method === 'GET' && (pathname === '/api/status' || pathname === '/openapi.json') && search === '';
    if (!probe && req.headers.authorization !== expected) return deny('unauthorized', 401);
    if (req.method === 'POST') {
      try { body = JSON.parse(await readBody(req) || '{}'); }
      catch { return deny('invalid-body', 400); }
    }
    const decision = decide({ method: req.method, pathname, search, body }, { kaName, subject, graphId });
    if (!probe && !['create', 'write', 'read'].includes(decision.code)) return deny(decision.code);
    const payload = decision.forward ? JSON.stringify(decision.forward) : null;
    // Rebuilt, never forwarded: fixed route + pinned name + canonical graph parameter.
    const upstreamPath = probe ? pathname : `${decision.path}${decision.query || ''}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), upstreamTimeoutMs);
    try {
      const response = await fetchImpl(`${upstream}${upstreamPath}`, {
        method: req.method,
        headers: { authorization: `Bearer ${token}`, ...(payload ? { 'content-type': 'application/json' } : {}) },
        body: payload ?? undefined,
        signal: controller.signal,
      });
      const text = await response.text();
      res.writeHead(response.status, { 'content-type': response.headers.get('content-type') || 'application/json' });
      res.end(text);
    } catch {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Upstream unavailable', code: 'GUARD_UPSTREAM' }));
    } finally { clearTimeout(timer); }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    token: expected.slice('Bearer '.length),
    kaName,
    subject,
    refusals,
    async close() { await new Promise((resolve) => server.close(resolve)); },
  };
}
