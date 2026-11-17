#!/usr/bin/env node
// Hermes-native curator backend for the aipharmagent pipeline.
//
// Replaces the `opencode run --agent aipharmagent-curator` subprocess with a direct
// chat-completion call against the same 9router OpenAI-compatible endpoint the
// OpenCode provider already uses.
//
// Why this is not a weakening of the curator contract:
//   - The versioned prompt at prompts/aipharmagent-curator.md is the system message,
//     byte for byte. Its SHA-256 is the proposal's `promptVersion`, so a prompt change
//     still invalidates older proposals exactly as before.
//   - The model gets no tool surface at all (the OpenCode agent relied on a
//     deny-everything permission list). Here there is no tool channel to deny.
//   - Output stays bounded by MAX_BYTES, JSON-only, and the caller still applies
//     validateResult() with exact substring quotation checks against the segments.
//   - No implicit file, network or session state is created per call.
//
// Extraction only. Nothing here approves, publishes, promotes or mutates the graph.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const MAX_BYTES = 256 * 1024;
// Evidence envelope + instruction overhead is tiny; the prompt itself is the largest part.
const MAX_PROMPT_BYTES = 128 * 1024;

export const CURATOR_PROMPT_PATH = path.join(root, "prompts/aipharmagent-curator.md");

export const DEFAULT_MODEL = process.env.AIPHARM_CURATOR_MODEL || "cx/gpt-6.1-sol";
export const DEFAULT_BASE_URL = process.env.AIPHARM_CURATOR_BASE_URL || "http://127.0.0.1:20128/v1";
const DEFAULT_API_KEY = process.env.AIPHARM_CURATOR_API_KEY || "sk_9router";

async function readBounded(file, maxBytes, label) {
  const handle = await fs.open(file, "r");
  try {
    if (!(await handle.stat()).isFile()) throw new Error(`Expected a regular file: ${label}`);
    const buffer = Buffer.alloc(maxBytes + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await handle.read(buffer, size, buffer.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > maxBytes) throw new Error(`${label} exceeds ${maxBytes} bytes`);
    return buffer.subarray(0, size).toString("utf8");
  } finally {
    await handle.close();
  }
}

export async function loadCuratorPrompt() {
  const prompt = await readBounded(CURATOR_PROMPT_PATH, MAX_PROMPT_BYTES, "Curator prompt");
  if (!prompt.trim()) throw new Error("Curator prompt is empty");
  return prompt;
}

/**
 * Whitelist of network error codes safe to persist in an attempt receipt.
 * Anything else (including DNS names, ports, URLs and header fragments) is dropped.
 */
export function transportCode(error) {
  const code = typeof error?.code === "string" ? error.code : "";
  return /^E[A-Z0-9]{2,20}$/.test(code) ? code : "";
}

/**
 * One bounded, tool-free completion. Returns the assistant message content string.
 * `fetchImpl` is injectable so tests never touch the network.
 */
export async function completeOnce({
  prompt,
  payload,
  model = DEFAULT_MODEL,
  baseUrl = DEFAULT_BASE_URL,
  apiKey = DEFAULT_API_KEY,
  timeoutMs = 120000,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof prompt !== "string" || !prompt.trim()) throw new Error("Missing curator prompt");
  if (typeof payload !== "string" || !payload.trim()) throw new Error("Missing curator payload");
  if (Buffer.byteLength(payload) > MAX_BYTES) throw new Error("Curator payload exceeds 256 KiB");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 600000) throw new Error("timeoutMs must be 1–600000");

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      signal: ac.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        // No `tools` and no `tool_choice`: the curator cannot act, only extract.
        temperature: 0,
        stream: false,
        messages: [
          { role: "system", content: prompt },
          { role: "user", content: payload },
        ],
      }),
    });
  } catch (error) {
    clearTimeout(timer);
    if (error.name === "AbortError") throw new Error("Curator document timed out");
    // A transport error can carry the endpoint or an `Authorization` fragment in its message
    // (e.g. "ECONNREFUSED 127.0.0.1:20128 key=..."). Attempt receipts persist this string, so
    // only a whitelisted error code may cross this boundary, never free-form text.
    throw new Error(`Curator request failed${transportCode(error) ? `: ${transportCode(error)}` : ""}`);
  }
  clearTimeout(timer);

  if (!response.ok) {
    // Never echo the endpoint, key or body; status is enough for the attempt receipt.
    throw new Error(`Curator endpoint returned HTTP ${response.status}`);
  }

  const raw = await response.text();
  if (Buffer.byteLength(raw) > MAX_BYTES) throw new Error("Curator output exceeds 256 KiB");
  let body;
  try { body = JSON.parse(raw); } catch { throw new Error("Curator endpoint returned non-JSON envelope"); }

  const content = body?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new Error("Incomplete curator response");
  if (Buffer.byteLength(content) > MAX_BYTES) throw new Error("Curator output exceeds 256 KiB");

  // Refuse a response that clearly used a tool channel, mirroring the old CLI check.
  if (Array.isArray(body?.choices?.[0]?.message?.tool_calls) && body.choices[0].message.tool_calls.length) {
    throw new Error("Curator CLI error or unexpected tool use");
  }

  return stripFences(content);
}

// Tolerate a model that wraps JSON in fences; validation still has to pass afterwards.
export function stripFences(text) {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(trimmed);
  return fenced ? fenced[1] : trimmed;
}

/** Parse and require a single JSON object. Callers then run validateResult(). */
export function parseCuratorJson(content) {
  let parsed;
  try { parsed = JSON.parse(content); } catch (error) {
    throw new Error(`Curator returned invalid JSON: ${error.message.slice(0, 160)}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Curator JSON must be an object");
  return parsed;
}

/**
 * runCurator-compatible entry point: takes the same prompt string the OpenCode
 * backend received and returns the parsed result object.
 */
export async function runCuratorHermes(prompt, { timeoutMs = 120000, ...options } = {}) {
  const systemPrompt = await loadCuratorPrompt();
  const content = await completeOnce({ prompt: systemPrompt, payload: prompt, timeoutMs, ...options });
  return parseCuratorJson(content);
}

export async function ledgerAppend({ directory = root, record } = {}) {
  const reportDir = path.join(directory, "data/automation");
  await fs.mkdir(reportDir, { recursive: true, mode: 0o700 });
  const info = await fs.lstat(reportDir);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Unsafe automation report directory");
  const ledger = path.join(reportDir, "sessions.json");
  let records = [];
  try {
    const stat = await fs.lstat(ledger);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 262144) throw new Error("Unsafe automation ledger");
    records = JSON.parse(await fs.readFile(ledger, "utf8"));
    if (!Array.isArray(records)) throw new Error("Invalid automation ledger");
  } catch (error) { if (error.code !== "ENOENT") throw error; }
  records.push(record);
  const pending = `${ledger}.${process.pid}.tmp`;
  await fs.writeFile(pending, `${JSON.stringify(records.slice(-200))}\n`, { mode: 0o600, flag: "wx" });
  await fs.rename(pending, ledger);
}
