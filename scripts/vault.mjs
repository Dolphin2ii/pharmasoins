#!/usr/bin/env node
import fs from "node:fs/promises";
import { constants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MAX_BYTES, MAX_FILE_BYTES } from "./intake.mjs";
import { ingestThroughGate, HermesGateRefusal } from "./hermes-ingest.mjs";
import { budgetPath, releaseDocument, reserveDocument } from "./hermes-budget.mjs";
import { convertPolicy } from "./hermes-convert.mjs";
import { verifyIntakeCheckpoint } from './checkpoint-integrity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const VAULT_FOLDER = process.env.AIPHARM_VAULT_FOLDER || path.join(root, "inbox", "vault-source");
const extensions = new Set([".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".webp", ".txt", ".md", ".html", ".csv"]);
const textExtensions = new Set([".md", ".txt", ".html", ".csv"]);

async function noSymlinks(directory) {
  if (directory.split(path.sep).includes("..")) throw new Error("Path traversal is not allowed");
  const resolved = path.resolve(directory);
  let current = path.parse(resolved).root;
  for (const part of resolved.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("Vault/state path must contain only real directories");
  }
  return resolved;
}

async function savePrivateJSON(filename, value) {
  const pending = `${filename}.${randomUUID()}.tmp`;
  try {
    const handle = await fs.open(pending, "wx", 0o600);
    try { await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`); await handle.sync(); } finally { await handle.close(); }
    await fs.rename(pending, filename);
    const directory = await fs.open(path.dirname(filename), "r");
    try { await directory.sync(); } finally { await directory.close(); }
  } finally { await fs.rm(pending, { force: true }); }
}

// A single frontmatter property, not a general YAML parser; keep the source URL in the note too.
function sourceURL(bytes, extension) {
  if (extension !== ".md") return;
  const frontmatter = bytes.toString("utf8").match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  const values = frontmatter?.split(/\r?\n/).filter((line) => /^source_url\s*:/.test(line)) || [];
  if (!values.length) return;
  if (values.length !== 1) throw new Error("Use one source_url frontmatter property");
  let value = values[0].slice(values[0].indexOf(":") + 1).trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  let url;
  try { url = new URL(value); } catch { throw new Error("source_url must be an absolute HTTPS URL"); }
  if (url.protocol !== "https:" || url.username || url.password || /[\s<>"']/.test(value)) throw new Error("source_url must be an HTTPS URL without credentials or whitespace");
  return value;
}

// Only this dedicated folder's direct children are eligible; never recurse into the personal vault.
export async function runVault({ folder = VAULT_FOLDER, inbox = process.env.AIPHARM_INBOX || path.join(root, "inbox"), limit = 20, dryRun = false, ingestFn = ingestThroughGate } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Limit must be an integer from 1 to 100");
  folder = await noSymlinks(folder);
  if (inbox.split(path.sep).includes("..")) throw new Error("Path traversal is not allowed");
  inbox = path.resolve(inbox);
  const relative = path.relative(path.dirname(folder), inbox);
  if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))) throw new Error("State must be outside the vault");
  // Containment preflight: with the default gate and the gate off, touch nothing — no cursor move, no
  // source read, no per-item failure. An injected ingest implementation (tests, operators) is exempt.
  if (ingestFn === ingestThroughGate && !convertPolicy().enabled) {
    return { dryRun, attempted: 0, ingested: 0, unchanged: 0, failed: [], truncated: false, deferred: true, containment: 'hermes-gate-off' };
  }
  const statePath = path.join(inbox, "vault-state.json");
  let lock;
  let state = {};
  if (!dryRun) {
    await fs.mkdir(inbox, { recursive: true, mode: 0o700 });
    await noSymlinks(inbox);
    lock = await fs.open(path.join(inbox, ".vault.lock"), "wx", 0o600);
  } else {
    try { await noSymlinks(inbox); } catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  try {
    try {
      const handle = await fs.open(statePath, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error("Invalid vault state");
        state = JSON.parse(await handle.readFile("utf8"));
        if (!state || Array.isArray(state) || typeof state !== "object" || Object.values(state).some((value) => typeof value === "string" ? !/^[a-f0-9]{64}$/.test(value) : !value || Array.isArray(value) || !/^[a-f0-9]{64}$/.test(value.hash) || typeof value.slug !== "string")) throw new Error("Invalid vault state");
      } finally { await handle.close(); }
    } catch (error) { if (error.code !== "ENOENT") throw error; }
    const cursorPath = path.join(inbox, "vault-cursor.json");
    let lastAttempt = "";
    try {
      const handle = await fs.open(cursorPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > 4096) throw new Error("Invalid vault cursor");
        const bytes = Buffer.alloc(4097);
        let size = 0;
        while (size < bytes.length) {
          const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
          if (!bytesRead) break;
          size += bytesRead;
        }
        if (size > 4096) throw new Error("Invalid vault cursor");
        const cursor = JSON.parse(bytes.subarray(0, size).toString("utf8"));
        if (!cursor || typeof cursor.lastAttempt !== "string" || !cursor.lastAttempt || /[/\\\\\0]/.test(cursor.lastAttempt) || Buffer.byteLength(cursor.lastAttempt) > 255) throw new Error("Invalid vault cursor");
        lastAttempt = cursor.lastAttempt;
      } finally { await handle.close(); }
    } catch (error) { if (error.code !== "ENOENT") throw error; }
    const result = { dryRun, attempted: 0, ingested: 0, unchanged: 0, failed: [], truncated: false, deferred: 0 };
  // Only the shared boundary is budgeted; an injected ingest implementation (tests, operators) is not.
  const gated = ingestFn === ingestThroughGate;
    let scanned = 0;
    const entries = [];
    const directory = await fs.opendir(folder);
    // shortcut: rotation covers only the first 1000 directory entries; use a dedicated smaller folder for larger intakes.
    for await (const entry of directory) {
      if (++scanned > 1000) { result.truncated = true; break; }
      if (!entry.isFile() || entry.name.startsWith(".") || /^readme(?:\.|$)/i.test(entry.name) || !extensions.has(path.extname(entry.name).toLowerCase())) continue;
      entries.push(entry);
    }
    entries.sort((a, b) => (a.name > lastAttempt ? 0 : 1) - (b.name > lastAttempt ? 0 : 1) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (result.attempted >= limit) { result.truncated = true; break; }
      // Reserve the cycle's document slot before the cursor moves or the source is read: an exhausted
      // budget must leave the cursor, the file and the fairness state untouched.
      let reservation = null;
      if (gated) {
        try { reservation = await reserveDocument({ file: budgetPath(), stage: "vault" }); }
        catch (error) {
          result.deferred += entries.length - result.attempted;
          result.truncated = true;
          break;
        }
      }
      if (!dryRun) await savePrivateJSON(cursorPath, { lastAttempt: entry.name });
      let temp;
      result.attempted++;
      try {
        const extension = path.extname(entry.name).toLowerCase();
        const maxBytes = textExtensions.has(extension) ? MAX_BYTES : MAX_FILE_BYTES;
        const sizeLabel = `${maxBytes / (1024 * 1024)} MB`;
        const handle = await fs.open(path.join(folder, entry.name), constants.O_RDONLY | constants.O_NOFOLLOW);
        let bytes;
        try {
          const stat = await handle.stat();
          if (!stat.isFile() || stat.size > maxBytes) throw new Error(`Source is not a regular file under ${sizeLabel}`);
          // Bound the read even if another process grows the file after stat.
          bytes = Buffer.alloc(maxBytes + 1);
          let length = 0;
          while (length < bytes.length) {
            const { bytesRead } = await handle.read(bytes, length, bytes.length - length, null);
            if (!bytesRead) break;
            length += bytesRead;
          }
          if (length > maxBytes) throw new Error(`Source exceeds ${sizeLabel}`);
          bytes = bytes.subarray(0, length);
        } finally { await handle.close(); }
        const hash = createHash("sha256").update(bytes).digest("hex");
        const key = encodeURIComponent(entry.name);
        if (state[key]?.hash === hash) {
          await verifyIntakeCheckpoint({ inbox, slug: state[key].slug });
          result.unchanged++; result.attempted--; continue;
        }
        temp = await fs.mkdtemp(path.join(os.tmpdir(), "aipharm-vault-"));
        const snapshot = path.join(temp, `source${extension}`);
        await fs.writeFile(snapshot, bytes, { mode: 0o600 });
        const source = sourceURL(bytes, extension) || `urn:aipharmagent:vault:${key}`;
        const receipt = await ingestFn({ file: snapshot, name: entry.name, source }, { dryRun }, gated ? { reservation, budget: budgetPath(), stage: "vault" } : {});
        reservation = null; // the boundary settled it exactly once
        if (!dryRun) {
          await verifyIntakeCheckpoint({ inbox, slug: receipt?.slug });
          state[key] = { hash, slug: receipt.slug };
          await savePrivateJSON(statePath, state);
        }
        result.ingested++;
      } catch (error) {
        // A stage/cycle deadline pauses the whole stage: stop reading further files and count the
        // unattempted ones as deferred instead of failed.
        if (error instanceof HermesGateRefusal && error.category === 'hermes-stage-deadline') {
          reservation = null; // the boundary settled it exactly once
          result.deferred += entries.length - result.attempted;
          result.truncated = true;
          break;
        }
        // Failed sources are never checkpointed, so the next invocation retries them.
        result.failed.push({ name: entry.name, error: error.message });
      } finally {
        // Release only when the boundary never saw the reservation (unchanged/failed before handoff).
        if (reservation) await releaseDocument({ file: budgetPath(), id: reservation.id }).catch(() => {});
        if (temp) await fs.rm(temp, { recursive: true, force: true });
      }
    }
    return result;
  } finally {
    if (lock) { await lock.close(); await fs.rm(path.join(inbox, ".vault.lock")); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const invalid = args.find((arg) => arg !== "--dry-run" && !/^--limit=\d+$/.test(arg));
  if (invalid) { console.error(`Unknown argument: ${invalid}`); process.exitCode = 1; }
  else runVault({ dryRun: args.includes("--dry-run"), limit: Number(args.find((arg) => arg.startsWith("--limit="))?.slice(8) || 20) }).then((result) => {
    console.log(JSON.stringify(result, null, 2));
    if (result.failed.length) process.exitCode = 1;
  }).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
