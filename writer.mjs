import express from "express";
import { scryptSync, timingSafeEqual } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isIP } from "node:net";
import { stageContribution } from "./scripts/contribution.mjs";
import { MAX_BYTES, MAX_FILE_BYTES } from "./scripts/intake.mjs";

const TRUSTED_PROXIES = new Set((process.env.AIPHARM_TRUSTED_PROXIES || "127.0.0.1,::1,::ffff:127.0.0.1,172.18.0.1,::ffff:172.18.0.1")
  .split(",").map((value) => value.trim()).filter(Boolean));

// Forwarded client addresses are trusted only from the local reverse proxy; direct peers cannot rotate X-Real-IP.
export function rateLimitKey(req) {
  const peer = String(req.socket?.remoteAddress || "");
  const forwarded = req.headers?.["x-real-ip"];
  return TRUSTED_PROXIES.has(peer) && typeof forwarded === "string" && isIP(forwarded) ? forwarded : (peer || "unknown");
}

export function verifyPassword(password, encoded = process.env.AIPHARM_WRITER_PASSWORD_HASH || "") {
  const [salt, hex] = encoded.split(":");
  if (!salt || !/^[a-f0-9]{128}$/.test(hex || "") || typeof password !== "string" || password.length > 256) return false;
  const expected = Buffer.from(hex, "hex");
  return timingSafeEqual(scryptSync(password, salt, 64), expected);
}

export function mountWriter(app, ingest) {
  const attempts = new Map();
  let busy = false;
  app.use("/writer-api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.method !== "POST") return res.sendStatus(405);
    if (req.headers.origin && req.headers.origin !== "https://aipharmagent.com") return res.sendStatus(403);
    const now = Date.now();
    for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
    const address = rateLimitKey(req);
    const previous = attempts.get(address) || { count: 0, until: now + 60000 };
    if (previous.count >= 10 || attempts.size >= 1000) return res.status(429).json({ error: "Too many attempts; retry in one minute" });
    const match = /^Basic ([A-Za-z0-9+/=]+)$/.exec(req.headers.authorization || "");
    const credentials = match ? Buffer.from(match[1], "base64").toString() : "";
    if (!credentials.startsWith("owner:") || !verifyPassword(credentials.slice(6))) {
      previous.count++;
      attempts.set(address, previous);
      return res.status(401).json({ error: "Owner password required" });
    }
    if (req.headers["content-type"]?.split(";")[0] !== "application/octet-stream") return res.sendStatus(415);
    next();
  });
  const fileBody = express.raw({ type: "application/octet-stream", limit: MAX_FILE_BYTES, inflate: false });
  const textBody = express.raw({ type: "application/octet-stream", limit: MAX_BYTES, inflate: false });
  const contributionBody = express.raw({ type: "application/octet-stream", limit: 128 * 1024, inflate: false });
  app.post("/writer-api/intake", (req, res, next) => {
    const parser = req.query.kind === "file" ? fileBody : req.query.kind === "contribution" ? contributionBody : textBody;
    parser(req, res, next);
  }, async (req, res) => {
    if (busy) return res.status(429).json({ error: "An intake is running; retry later" });
    busy = true;
    let dir;
    try {
      if (req.query.noPatientData !== "true") return res.status(400).json({ error: "Confirm this document contains no patient-identifying information" });
      const kind = req.query.kind;
      if (kind === "contribution") {
        if (req.body.length > 128 * 1024) throw new Error("Contribution exceeds limit");
        return res.json(await stageContribution(JSON.parse(req.body.toString("utf8")), ingest));
      }
      let input;
      if (kind === "file") {
        const filename = String(req.query.filename || "");
        const ext = path.extname(filename).toLowerCase();
        if (![".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".webp", ".txt", ".md", ".html", ".csv"].includes(ext)) throw new Error("Unsupported file type");
        dir = await fs.mkdtemp(path.join(os.tmpdir(), "aipharm-owner-"));
        await fs.chmod(dir, 0o700);
        const file = path.join(dir, `upload${ext}`);
        await fs.writeFile(file, req.body, { mode: 0o600 });
        input = { file, name: path.basename(filename, ext) };
      } else if (kind === "url") input = { url: req.body.toString("utf8").trim() };
      else if (kind === "text") input = { text: req.body.toString("utf8") };
      else throw new Error("Choose file, url, or text");
      res.json(await ingest(input));
    } catch (error) {
      console.error("writer intake:", error.message);
      res.status(400).json({ error: "Intake failed. Check the source, file size, extracted text, and server queue before retrying." });
    } finally {
      busy = false;
      if (dir) await fs.rm(dir, { recursive: true, force: true });
    }
  });
  app.use("/writer-api", (err, _req, res, _next) => {
    res.status(err.status || 500).json({ error: err.status === 413 ? `Request exceeds ${err.limit === 128 * 1024 ? "128 KB" : err.limit === MAX_FILE_BYTES ? "50 MB" : "8 MB"}` : "Invalid intake request" });
  });
}
