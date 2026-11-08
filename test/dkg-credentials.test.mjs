import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadToken } from "../scripts/dkg.mjs";

test("only explicit pharmacy credentials are used, never a generic daemon token file", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "aipharm-token-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, ".dkg"));
  await fs.writeFile(path.join(dir, ".dkg", "auth.token"), "synthetic-unrelated-token\n");
  const old = { HOME: process.env.HOME, DKG_API_TOKEN: process.env.DKG_API_TOKEN, DKG_AUTH_TOKEN: process.env.DKG_AUTH_TOKEN };
  t.after(() => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.HOME = dir;
  delete process.env.DKG_API_TOKEN;
  delete process.env.DKG_AUTH_TOKEN;
  assert.equal(await loadToken(), "");
  process.env.DKG_AUTH_TOKEN = "synthetic-pharmacy-token";
  assert.equal(await loadToken(), "synthetic-pharmacy-token");
  process.env.DKG_API_TOKEN = "synthetic-pharmacy-token-2";
  assert.equal(await loadToken(), "synthetic-pharmacy-token-2");
});

test("the pharmacy graph id cannot be retargeted at module load", () => {
  const run = spawnSync(process.execPath, ["-e", 'import("./scripts/dkg.mjs")'], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, AIPHARM_GRAPH_ID: "another-graph" },
    encoding: "utf8",
  });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /cannot retarget/);
});
