import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.AIPHARM_READER_TOKEN = "test-reader-token";
process.env.AIPHARM_GRAPH_ID = "aipharmagent";
process.env.DKG_API_TOKEN = "node-token";

const { createApp } = await import("../server.mjs");

function appServer() {
  const app = createApp();
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function toolText(response) {
  const raw = await response.text();
  const dataLine = raw.split(/\n/).find((line) => line.startsWith("data:"));
  const payload = JSON.parse(dataLine ? dataLine.slice(5) : raw);
  return payload.result?.content?.[0]?.text || JSON.stringify(payload);
}

test("reader can read graph_info and cannot write or skip the token", async () => {
  const server = await appServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const bogus = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: "Bearer wrong-token", "content-type": "application/json" }, body: "{}" });
    assert.equal(bogus.status, 401);

    const pubInfoRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 99, method: "tools/call", params: { name: "graph_info", arguments: {} } }),
    });
    assert.equal(pubInfoRes.status, 200);
    const pubInfo = JSON.parse(await toolText(pubInfoRes));
    assert.equal(pubInfo.access, "public-reader");
    assert.equal(pubInfo.contextGraphId, "aipharmagent");

    process.env.AIPHARM_PUBLIC_READ = "false";
    const denied = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(denied.status, 401);
    delete process.env.AIPHARM_PUBLIC_READ;

    const calls = [];
    const original = global.fetch;
    global.fetch = async (url, opts) => {
      const target = String(url);
      if (!target.includes("/api/query")) return original(url, opts);
      calls.push({ url: target, body: opts?.body });
      if (target.includes("trac-marketing")) return new Response("no", { status: 404 });
      return new Response(JSON.stringify({ head: { vars: ["o"] }, results: { bindings: [] } }), { status: 200 });
    };
    try {
      const ok = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { authorization: "Bearer test-reader-token", "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "graph_info", arguments: {} } }),
      });
      assert.equal(ok.status, 200);
      const info = JSON.parse(await toolText(ok));
      assert.equal(info.contextGraphId, "aipharmagent");
      assert.equal(info.access, "reader");

      const evidenceResponse = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { authorization: "Bearer test-reader-token", "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "search_evidence", arguments: { term: "pharm" } } }),
      });
      const evidence = JSON.parse(await toolText(evidenceResponse));
      assert.equal(evidence.view, "shared-working-memory");
      assert.deepEqual(evidence.evidence, []);
      assert.match(evidence.warning, /automatically curated; not human verified/);
      assert.match(evidence.warning, /pharmacist.*at use time/i);
      // One query per SWM schema; every call is shared memory, never a draft view.
      assert.equal(calls.length, 2);
      assert.equal(JSON.parse(calls[0].body).view, "shared-working-memory");
      assert.equal(JSON.parse(calls[1].body).view, "shared-working-memory");
      calls.length = 0;

      const bad = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { authorization: "Bearer test-reader-token", "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 2, method: "tools/call",
          params: { name: "search_graph", arguments: { sparql: "SELECT ?s ?p ?o WHERE { GRAPH <trac-marketing> { ?s ?p ?o } } LIMIT 5" } },
        }),
      });
      const badBody = await toolText(bad);
      assert.match(badBody, /pharmacy triple|error/i);
      assert.equal(calls.length, 0);

      const write = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { authorization: "Bearer test-reader-token", "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "write_working_memory", arguments: {} } }),
      });
      const writeBody = await toolText(write);
      assert.match(writeBody, /error|not found|unknown/i);
    } finally {
      global.fetch = original;
    }
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("dry-run curate shares only the reviewed fixture", async () => {
  const { spawnSync } = await import("node:child_process");
  const run = spawnSync(process.execPath, ["scripts/curate.mjs", "--dry-run", "--slug", "demo-pass"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, AIPHARM_INBOX: path.resolve(import.meta.dirname, "../fixtures/inbox-pass") },
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const summary = JSON.parse(run.stdout);
  assert.equal(summary.contextGraphId, "aipharmagent");
  assert.equal(summary.share.length, 1);
  const { readFile } = await import("node:fs/promises");
  const { reviewedAssetName } = await import("../scripts/curate.mjs");
  const payload = JSON.parse(await readFile(path.resolve(import.meta.dirname, "../fixtures/inbox-pass/demo-pass/demo-pass.jsonld"), "utf8"));
  assert.equal(summary.share[0].slug, reviewedAssetName(payload));
  assert.notEqual(summary.share[0].slug, "demo-pass");
});

test("dry-run stage names aipharmagent and does not share", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "aipharm-"));
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path.join(dir, "note.jsonld"), JSON.stringify({
    "@graph": [{
      "@id": "https://aipharmagent.com/ka/note/doc",
      "@type": "pharm:ClinicalDocument",
      name: "Note",
      sourceQuote: "texte",
      needsHumanReview: true,
      reviewStatus: "human_review",
    }],
  }));
  const { spawnSync } = await import("node:child_process");
  const run = spawnSync(process.execPath, ["scripts/stage.mjs", "--dry-run", dir], {
    cwd: path.resolve(import.meta.dirname, ".."),
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  const summary = JSON.parse(run.stdout);
  assert.equal(summary.contextGraphId, "aipharmagent");
  assert.equal(summary.share, false);
  assert.equal(summary.files, 1);
});

// ---- Streamable HTTP E2E over a real spawned server process ----
async function freePort() {
  const { createServer } = await import("node:net");
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function rpc(base, token, body) {
  const response = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`, "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, text: await toolText(response) };
}

test("owner and reader tool surfaces, get_evidence, 401 and capacity over Streamable HTTP", async () => {
  const { spawn } = await import("node:child_process");
  const { createServer } = await import("node:http");
  const root = path.resolve(import.meta.dirname, "..");
  // A local stub answers every SWM query with no bindings: this test proves transport/auth/limit
  // behaviour, not retrieval content (that is evidence.test.mjs).
  const stub = createServer((req, res) => {
    let size = 0;
    req.on("data", (chunk) => { size += chunk.length; if (size > 1_000_000) req.destroy(); });
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ result: { bindings: [] } }));
    });
  });
  await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
  const stubUrl = `http://127.0.0.1:${stub.address().port}`;
  const port = await freePort();
  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: root,
    env: {
      ...process.env, AIPHARM_MCP_PORT: String(port), AIPHARM_MCP_HOST: "127.0.0.1",
      AIPHARM_READER_TOKEN: "e2e-reader-token", AIPHARM_OWNER_TOKEN: "e2e-owner-token",
      AIPHARM_ALLOWED_HOSTS: "127.0.0.1", DKG_API_URL: stubUrl, DKG_API_TOKEN: "node-token",
    },
    stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        const health = await fetch(`${base}/health`);
        if (health.ok) break;
      } catch { /* not listening yet */ }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const bogus = await fetch(`${base}/mcp`, { method: "POST", headers: { authorization: "Bearer bad-token", "content-type": "application/json" }, body: "{}" });
    assert.equal(bogus.status, 401);

    const pubListRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 8, method: "tools/list", params: {} }),
    });
    assert.equal(pubListRes.status, 200);
    const pubTools = JSON.parse(await toolText(pubListRes)).result.tools.map((tool) => tool.name).sort();
    assert.deepEqual(pubTools, ["get_document", "get_evidence", "graph_info", "list_topics", "search_catalog", "search_evidence", "search_graph", "search_products"]);

    const list = (token) => rpc(base, token, { jsonrpc: "2.0", id: 10, method: "tools/list", params: {} });
    const readerTools = JSON.parse((await list("e2e-reader-token")).text).result.tools.map((tool) => tool.name).sort();
    for (const name of ["get_document", "get_evidence", "graph_info", "list_topics", "search_catalog", "search_evidence", "search_graph", "search_products"]) assert.ok(readerTools.includes(name), name);
    assert.equal(readerTools.includes("stage_source"), false, "a reader can never stage a source");

    const ownerTools = JSON.parse((await list("e2e-owner-token")).text).result.tools.map((tool) => tool.name);
    assert.ok(ownerTools.includes("stage_source"), "the owner token exposes stage_source");

    // A reader cannot even call the owner tool by name: the tool is not registered for that session.
    const deniedStage = await rpc(base, "e2e-reader-token", {
      jsonrpc: "2.0", id: 9, method: "tools/call",
      params: { name: "stage_source", arguments: { text: "synthetic", noPatientData: true } },
    });
    assert.match(deniedStage.text, /not found|unknown|error/i);

    const info = JSON.parse((await rpc(base, "e2e-reader-token", { jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "graph_info", arguments: {} } })).text);
    assert.equal(info.contextGraphId, "aipharmagent");
    assert.equal(info.view, "shared-working-memory");

    const evidence = JSON.parse((await rpc(base, "e2e-reader-token", {
      jsonrpc: "2.0", id: 12, method: "tools/call",
      params: { name: "get_evidence", arguments: { id: "https://aipharmagent.org/claim/pl67-2024-c31-presentation/c08" } },
    })).text);
    assert.equal(evidence.view, "shared-working-memory");
    assert.equal(evidence.evidence, null, "nothing is invented when SWM has no match");
    assert.match(evidence.warning, /automatically curated; not human verified/);

    const search = JSON.parse((await rpc(base, "e2e-reader-token", {
      jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "search_evidence", arguments: { term: "Loi 67" } },
    })).text);
    assert.deepEqual(search.evidence, []);

    // 60 read calls per token per 60s: the 61st is refused with a bounded capacity error.
    const sparql = 'SELECT ?o WHERE { <https://aipharmagent.org/doc/p10-consolide-2026-10-15> <http://www.w3.org/2000/01/rdf-schema#label> ?o } LIMIT 1';
    let refused = null;
    for (let index = 0; index < 62 && !refused; index++) {
      const out = await rpc(base, "e2e-reader-token", { jsonrpc: "2.0", id: 100 + index, method: "tools/call", params: { name: "search_graph", arguments: { sparql } } });
      if (/capacity/i.test(out.text)) refused = out.text;
    }
    assert.ok(refused, "the read cap is enforced");
    assert.match(refused, /retry later/);
  } finally {
    child.kill("SIGKILL");
    await new Promise((resolve) => stub.close(resolve));
  }
});

test("POST /mcp rejects malformed JSON and oversized payloads with bounded JSON errors and no stack traces", async () => {
  const server = await appServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const malformed = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: '{"broken":',
    });
    assert.equal(malformed.status, 400);
    assert.match(malformed.headers.get("content-type") || "", /^application\/json/);
    const malformedText = await malformed.text();
    assert.doesNotMatch(malformedText, /SyntaxError|node_modules|body-parser|<pre>/i);
    const malformedJson = JSON.parse(malformedText);
    assert.equal(malformedJson.jsonrpc, "2.0");
    assert.equal(malformedJson.error?.code, -32700);
    assert.equal(malformedJson.id, null);

    const oversized = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ pad: "a".repeat(110 * 1024) }),
    });
    assert.equal(oversized.status, 413);
    assert.match(oversized.headers.get("content-type") || "", /^application\/json/);
    const oversizedText = await oversized.text();
    assert.doesNotMatch(oversizedText, /PayloadTooLargeError|node_modules|<pre>/i);
    const oversizedJson = JSON.parse(oversizedText);
    assert.equal(oversizedJson.jsonrpc, "2.0");
    assert.equal(oversizedJson.error?.code, -32700);
    assert.equal(oversizedJson.id, null);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
