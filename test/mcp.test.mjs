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
    const denied = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(denied.status, 401);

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
      assert.equal(calls.length, 1);
      assert.equal(JSON.parse(calls[0].body).view, "shared-working-memory");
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
