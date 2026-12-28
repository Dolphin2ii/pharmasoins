#!/usr/bin/env node
/**
 * Builds an atomic in-memory read-through SWM snapshot mirror (`data/swm-snapshot.json`)
 * directly from local DKG v10 SWM (`127.0.0.1:9200`). Allows `pharmasoins-mcp.service`
 * to hydrate all 21 domain indexes + full protocol/guideline/decision-tree details in < 50 ms
 * and serve `/api/clinical-search` in < 20 ms without waiting on Oxigraph SPARQL.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportPharmasoinsGraphSnapshot } from '../pharmasoins-graph.mjs';
import { pharmasoinsGraphId } from './dkg.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_OUT = path.join(ROOT, 'data', 'swm-snapshot.json');
const DEFAULT_GRAPH = '0xE1c9E8C85fBA8FE36cb448dD94662e338D4E7155/pharmasoins-curated';

function parseCliArgs(argv) {
  const out = {
    graph: process.env.PHARMASOINS_DKG_GRAPH_ID || DEFAULT_GRAPH,
    out: DEFAULT_OUT,
    languages: ['fr', 'en'],
    includeDetails: true,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--graph' && argv[i + 1]) out.graph = argv[++i];
    else if (arg === '--out' && argv[i + 1]) out.out = path.resolve(argv[++i]);
    else if (arg === '--languages' && argv[i + 1]) out.languages = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--no-details') out.includeDetails = false;
    else if (arg === '--json') out.json = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
  }
  return out;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/build-swm-snapshot.mjs [--graph <graphId>] [--out <path>] [--languages fr,en] [--no-details] [--json]');
    process.exit(0);
  }
  const safeGraph = pharmasoinsGraphId({ PHARMASOINS_DKG_GRAPH_ID: opts.graph });
  const snapshot = await exportPharmasoinsGraphSnapshot({
    graphId: safeGraph,
    languages: opts.languages,
    includeDetails: opts.includeDetails,
  });

  const resolved = path.resolve(opts.out);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmpPath = `${resolved}.tmp.${process.pid}.${Date.now()}`;
  const serialized = JSON.stringify(snapshot);
  fs.writeFileSync(tmpPath, serialized, 'utf8');
  fs.renameSync(tmpPath, resolved);

  const summary = {
    ok: true,
    graphId: safeGraph,
    out: resolved,
    bytes: Buffer.byteLength(serialized, 'utf8'),
    ...snapshot.counts,
  };
  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`swm-snapshot: wrote ${summary.indexEntryCount} index entries + ${summary.detailEntryCount} details (${summary.bytes} bytes) in ${summary.elapsedMs} ms`);
  }
}

const isMainModule = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  main().catch((err) => {
    console.error(`build-swm-snapshot error: ${err?.message || String(err)}`);
    process.exit(1);
  });
}
