#!/usr/bin/env node
import path from "node:path";
import { pathToFileURL } from "node:url";
import { derivePrivacyScreeningEvidence } from "./resolve-source-reuse.mjs";
import { refusePrivacyAdjudication } from "./privacy-exceptions.mjs";

// `derive` prints hash-only layout geometry as evidence for an exact-artifact privacy decision.
// `apply` is refused: no adjudication mechanism is defined, so no exception may be written.
async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2 || !["derive", "apply"].includes(args[0]) || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/.test(args[1])) {
    throw new Error("Usage: privacy-screening.mjs derive|apply SLUG");
  }
  // Refuse before reading inputs or touching any path. Geometry and hashes are not clearance.
  if (args[0] === "apply") refusePrivacyAdjudication();
  const inbox = process.env.AIPHARM_INBOX || path.resolve("inbox");
  const evidence = await derivePrivacyScreeningEvidence({ dir: path.resolve(inbox, args[1]) });
  console.log(JSON.stringify(evidence, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message || error); process.exitCode = 1; });
}
