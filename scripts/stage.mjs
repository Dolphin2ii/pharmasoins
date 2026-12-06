#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { GRAPH_ID, chunk, dkgRequest, ensureGraph, slug, triplesForEntity } from "./dkg.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const positional = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const jsonldDir = positional[0] || path.join(root, "kg/jsonld");
const dryRun = process.argv.includes("--dry-run");
if (process.argv.includes("--share")) throw new Error("stage does not share. Use scripts/curate.mjs on a reviewed drop.");
const WRITE_CHUNK = 400;

async function loadBatches() {
  const names = (await fs.readdir(jsonldDir)).filter((name) => name.endsWith(".jsonld")).sort();
  const batches = [];
  for (const file of names) {
    const payload = JSON.parse(await fs.readFile(path.join(jsonldDir, file), "utf8"));
    const entities = payload["@graph"];
    if (!Array.isArray(entities) || !entities.length) throw new Error(`${file}: missing @graph`);
    const quads = entities.flatMap(triplesForEntity);
    batches.push({ file, name: slug(file.replace(/\.jsonld$/, "")), quads, entities: entities.length });
  }
  return batches;
}

async function main() {
  const batches = await loadBatches();
  const summary = {
    contextGraphId: GRAPH_ID,
    files: batches.length,
    triples: batches.reduce((sum, batch) => sum + batch.quads.length, 0),
    share: false,
  };
  if (dryRun) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  await ensureGraph();
  for (const batch of batches) {
    await dkgRequest("POST", "/api/knowledge-assets", { contextGraphId: GRAPH_ID, name: batch.name });
    for (const quads of chunk(batch.quads, WRITE_CHUNK)) {
      await dkgRequest("POST", `/api/knowledge-assets/${batch.name}/wm/write`, { contextGraphId: GRAPH_ID, quads });
    }
    console.log(`${batch.file}: WM ${batch.name} (${batch.quads.length} triples)`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  });
}

export { loadBatches };
