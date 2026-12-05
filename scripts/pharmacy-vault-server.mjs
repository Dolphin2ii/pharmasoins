// Optional zero-install-on-workstation LAN Vault server for PharmaSoins.
// Stores ONLY client-encrypted files on disk (same directory layout as Chrome/Edge Shared Folder mode):
//   <dir>/vault.meta.json
//   <dir>/events/YYYY-MM/<ts>_<device>_<id>.enc
//   <dir>/snapshots/latest.snapshot.enc
//   <dir>/inbox/<ts>_<submissionId>.inbox.enc
// Serves static dist/ pages under strict CSP + /api/vault/* sync & iPad kiosk dropbox + SSE push.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildPages, CSP } from './build-pages.mjs';
import { generateAdaptiveQuestions, analyzeConsultation, assistConsultation } from '../clinical/shared/ai-clinical.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function loadLocalEnv(rootDir) {
  for (const name of ['.env', '.dev.vars']) {
    let text;
    try { text = fs.readFileSync(path.join(rootDir, name), 'utf8'); } catch { continue; }
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      const [, key, rest] = match;
      let value = rest.trim();
      const quote = value[0];
      if ((quote === '"' || quote === "'") && value.length >= 2 && value.endsWith(quote)) value = value.slice(1, -1);
      else value = value.replace(/\s+#.*$/, '').trim();
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}
const MONTH_DIR_RE = /^\d{4}-\d{2}$/;
const SAFE_FILE_RE = /^[A-Za-z0-9._-]+\.(?:enc|json)$/;
const SUBMISSION_ID_RE = /^[a-f0-9]{16,64}$/;
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};
const LEGACY_REDIRECTS = {
  '/intake': '/formulaire',
  '/intake.html': '/formulaire',
  '/register': '/inscription',
  '/register.html': '/inscription',
  '/staff': '/equipe',
  '/staff.html': '/equipe',
  '/invite': '/invitation',
  '/invite.html': '/invitation',
  '/soutenir': '/don',
  '/soutenir.html': '/don',
  '/comment': '/documents',
  '/comment.html': '/documents',
};

function parseCliArgs(argv) {
  const opts = {
    dir: path.join(ROOT, 'data', 'pharmacy-vault'),
    port: 8796,
    host: '127.0.0.1',
    useHttps: false,
    cert: null,
    key: null,
    distDir: path.join(ROOT, 'dist'),
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir' && argv[i + 1]) opts.dir = path.resolve(argv[++i]);
    else if (arg === '--port' && argv[i + 1]) opts.port = Number(argv[++i]);
    else if (arg === '--host' && argv[i + 1]) opts.host = String(argv[++i]);
    else if (arg === '--https') opts.useHttps = true;
    else if (arg === '--cert' && argv[i + 1]) opts.cert = path.resolve(argv[++i]);
    else if (arg === '--key' && argv[i + 1]) opts.key = path.resolve(argv[++i]);
    else if (arg === '--dist' && argv[i + 1]) opts.distDir = path.resolve(argv[++i]);
  }
  return opts;
}

export function lanIpv4Addresses() {
  const ifaces = os.networkInterfaces();
  const out = [];
  for (const entries of Object.values(ifaces)) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) out.push(entry.address);
    }
  }
  return [...new Set(out)];
}

function findOpenSsl() {
  const candidates = [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files (x86)\\Git\\usr\\bin\\openssl.exe',
  ];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore' });
      return bin;
    } catch { /* try next */ }
  }
  return null;
}

function ensureSelfSignedCert(vaultDir, lanIps) {
  const tlsDir = path.join(vaultDir, '.lan-tls');
  const certPath = path.join(tlsDir, 'cert.pem');
  const keyPath = path.join(tlsDir, 'key.pem');
  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
    return { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath), certPath, keyPath };
  }
  const openssl = findOpenSsl();
  if (!openssl) {
    throw new Error('openssl-not-found-for-lan-https: install OpenSSL or pass --cert and --key');
  }
  fs.mkdirSync(tlsDir, { recursive: true });
  const sanEntries = ['DNS:localhost', 'IP:127.0.0.1', ...lanIps.map((ip) => `IP:${ip}`)].join(',');
  const cnfPath = path.join(tlsDir, 'openssl.cnf');
  fs.writeFileSync(cnfPath, [
    '[req]',
    'prompt = no',
    'distinguished_name = dn',
    'x509_extensions = v3_ext',
    '[dn]',
    'CN = PharmaSoins Local Vault',
    '[v3_ext]',
    `subjectAltName = ${sanEntries}`,
    'keyUsage = digitalSignature, keyEncipherment',
    'extendedKeyUsage = serverAuth',
  ].join('\n'));
  execFileSync(openssl, [
    'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-days', '825', '-nodes',
    '-keyout', keyPath, '-out', certPath, '-config', cnfPath,
  ], { stdio: 'ignore' });
  try { fs.unlinkSync(cnfPath); } catch { /* ignore */ }
  return { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath), certPath, keyPath };
}

function setSecurityHeaders(res, extra = {}) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  setSecurityHeaders(res, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.writeHead(status);
  res.end(text);
}

async function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('payload-too-large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('invalid-json'));
      }
    });
    req.on('error', reject);
  });
}

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${crypto.randomBytes(6).toString('hex')}`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, filePath);
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function constantTimeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export async function startVaultServer(rawOptions = {}) {
  const opts = {
    dir: path.resolve(rawOptions.dir ?? path.join(ROOT, 'data', 'pharmacy-vault')),
    port: rawOptions.port ?? 8796,
    host: rawOptions.host ?? '127.0.0.1',
    useHttps: Boolean(rawOptions.useHttps || (rawOptions.cert && rawOptions.key)),
    cert: rawOptions.cert ?? null,
    key: rawOptions.key ?? null,
    distDir: path.resolve(rawOptions.distDir ?? path.join(ROOT, 'dist')),
  };

  if (!fs.existsSync(path.join(opts.distDir, 'tableau.html'))) {
    buildPages({ root: ROOT, outDir: opts.distDir });
  }
  fs.mkdirSync(path.join(opts.dir, 'events'), { recursive: true });
  fs.mkdirSync(path.join(opts.dir, 'snapshots'), { recursive: true });
  fs.mkdirSync(path.join(opts.dir, 'inbox'), { recursive: true });

  const lanIps = lanIpv4Addresses();
  let tlsCreds = null;
  if (opts.useHttps) {
    if (opts.cert && opts.key) {
      tlsCreds = { cert: fs.readFileSync(opts.cert), key: fs.readFileSync(opts.key) };
    } else {
      tlsCreds = ensureSelfSignedCert(opts.dir, lanIps);
    }
  }

  let updatedAt = Date.now();
  const sseClients = new Set();
  const broadcast = (type, detail = {}) => {
    updatedAt = Date.now();
    const frame = `event: ${type}\ndata: ${JSON.stringify({ updatedAt, ...detail })}\n\n`;
    for (const client of sseClients) {
      try { client.write(frame); } catch { sseClients.delete(client); }
    }
  };
  const pingTimer = setInterval(() => {
    for (const client of sseClients) {
      try { client.write(': ping\n\n'); } catch { sseClients.delete(client); }
    }
  }, 25_000);
  pingTimer.unref?.();

  const metaPath = path.join(opts.dir, 'vault.meta.json');
  const snapPath = path.join(opts.dir, 'snapshots', 'latest.snapshot.enc');

  const serveStatic = (req, res, pathname) => {
    const redirTarget = LEGACY_REDIRECTS[pathname];
    if (redirTarget) {
      setSecurityHeaders(res, { Location: redirTarget, 'cache-control': 'no-store' });
      res.writeHead(308);
      res.end();
      return;
    }
    const cleanPath = pathname === '/' ? '/index.html' : pathname;
    const candidates = [cleanPath];
    if (!path.extname(cleanPath)) candidates.push(`${cleanPath}.html`);
    let chosen = null;
    for (const rel of candidates) {
      const resolved = path.resolve(opts.distDir, rel.replace(/^\/+/, ''));
      if (!resolved.startsWith(opts.distDir + path.sep) && resolved !== opts.distDir) {
        setSecurityHeaders(res);
        res.writeHead(400);
        res.end('bad-path');
        return;
      }
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        chosen = resolved;
        break;
      }
    }
    if (!chosen) {
      const notFound = path.join(opts.distDir, '404.html');
      setSecurityHeaders(res, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      });
      res.writeHead(404);
      res.end(fs.existsSync(notFound) ? fs.readFileSync(notFound) : 'Not found');
      return;
    }
    const ext = path.extname(chosen);
    const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
    const cache = ext === '.html' ? 'no-store' : 'no-cache';
    setSecurityHeaders(res, { 'content-type': mime, 'cache-control': cache });
    res.writeHead(200);
    res.end(fs.readFileSync(chosen));
  };

  const handler = async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = reqUrl.pathname;

    if (pathname === '/api/ai/questions' || pathname === '/api/ai/analyze' || pathname === '/api/ai/assist') {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method-not-allowed' });
      const originHdr = req.headers.origin;
      const hostHdr = req.headers.host;
      if (originHdr) {
        let originOk = false;
        try { originOk = Boolean(hostHdr && new URL(originHdr).host === hostHdr); } catch { originOk = false; }
        if (!originOk) return sendJson(res, 403, { ok: false, code: 'origin-refused' });
      }
      let body;
      try { body = await readJsonBody(req, 64 * 1024); } catch (err) {
        return sendJson(res, err.message === 'payload-too-large' ? 413 : 400, { ok: false, code: err.message });
      }
      const env = {
        OPENCODE_GO_API_KEY: process.env.OPENCODE_GO_API_KEY || '',
        OPENCODE_GO_BASE_URL: process.env.OPENCODE_GO_BASE_URL || '',
        OPENCODE_GO_MODEL: process.env.OPENCODE_GO_MODEL || '',
      };
      const result = pathname === '/api/ai/questions'
        ? await generateAdaptiveQuestions(body ?? {}, { env })
        : (pathname === '/api/ai/assist'
          ? await assistConsultation(body ?? {}, { env })
          : await analyzeConsultation(body ?? {}, { env }));
      return sendJson(res, result?.code === 'mode-invalid' ? 400 : 200, result);
    }

    if (!pathname.startsWith('/api/vault/')) {
      return serveStatic(req, res, pathname);
    }

    const sub = pathname.slice('/api/vault'.length);
    const writeMethod = req.method === 'PUT' || req.method === 'POST' || req.method === 'DELETE';
    const originHdr = req.headers.origin;
    if (writeMethod && originHdr) {
      const hostHdr = req.headers.host;
      let originOk = false;
      try {
        const parsedOrigin = new URL(originHdr);
        originOk = Boolean(hostHdr && parsedOrigin.host === hostHdr);
      } catch { originOk = false; }
      if (!originOk) return sendJson(res, 403, { ok: false, code: 'origin-refused' });
    }

    const hasAuthHeader = typeof req.headers.authorization === 'string' && req.headers.authorization.length > 0;

    // 1. iPad / Tablet encrypted dropbox endpoint (Bearer kiosk token required; refuses plaintext).
    if (sub === '/inbox' && req.method === 'POST') {
      const meta = readJsonIfExists(metaPath);
      if (!meta?.kiosk?.enabled || !meta.kiosk?.pairingTokenHash) {
        return sendJson(res, 403, { ok: false, code: 'kiosk-disabled' });
      }
      const match = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
      const presented = match?.[1]?.trim() ?? '';
      if (!constantTimeHexEqual(sha256Hex(presented), meta.kiosk.pairingTokenHash)) {
        return sendJson(res, 401, { ok: false, code: 'kiosk-unauthorized' });
      }
      let envelope;
      try {
        envelope = await readJsonBody(req, 256 * 1024);
      } catch (err) {
        return sendJson(res, err.message === 'payload-too-large' ? 413 : 400, { ok: false, code: err.message });
      }
      if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)
          || 'form' in envelope || 'identity' in envelope || 'answers' in envelope) {
        return sendJson(res, 400, { ok: false, code: 'plaintext-refused' });
      }
      if (envelope.v !== 1 || envelope.alg !== 'P-256+HKDF-SHA256+AES-256-GCM'
          || envelope.vaultId !== meta.vaultId
          || !SUBMISSION_ID_RE.test(String(envelope.submissionId ?? ''))
          || typeof envelope.iv !== 'string' || typeof envelope.ct !== 'string'
          || typeof envelope.ephemeral?.x !== 'string' || typeof envelope.ephemeral?.y !== 'string') {
        return sendJson(res, 400, { ok: false, code: 'inbox-envelope-invalid' });
      }
      const fileName = `${String(Date.now()).padStart(15, '0')}_${envelope.submissionId}.inbox.enc`;
      atomicWriteJson(path.join(opts.dir, 'inbox', fileName), envelope);
      broadcast('inbox', { file: fileName, submissionId: envelope.submissionId });
      return sendJson(res, 201, { ok: true, submissionId: envelope.submissionId });
    }

    // Refuse kiosk Bearer tokens on any workstation read/mutation route.
    if (hasAuthHeader && sub !== '/health') {
      return sendJson(res, 403, { ok: false, code: 'kiosk-token-forbidden' });
    }

    if (sub === '/health' && req.method === 'GET') {
      const boundPort = server.address()?.port ?? opts.port;
      const scheme = tlsCreds ? 'https' : 'http';
      const lanUrls = lanIps.map((ip) => `${scheme}://${ip}:${boundPort}`);
      return sendJson(res, 200, {
        ok: true,
        mode: 'lan-vault',
        https: Boolean(tlsCreds),
        port: boundPort,
        host: opts.host,
        lanUrls,
        hasMeta: fs.existsSync(metaPath),
      });
    }

    if (sub === '/stream' && req.method === 'GET') {
      setSecurityHeaders(res, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      });
      res.writeHead(200);
      res.write(`event: ready\ndata: ${JSON.stringify({ updatedAt })}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    if (sub === '/meta') {
      if (req.method === 'GET') {
        const meta = readJsonIfExists(metaPath);
        if (!meta) return sendJson(res, 404, { ok: false, code: 'meta-missing' });
        return sendJson(res, 200, { ok: true, meta });
      }
      if (req.method === 'PUT') {
        let meta;
        try { meta = await readJsonBody(req, 256 * 1024); } catch (err) {
          return sendJson(res, 400, { ok: false, code: err.message });
        }
        if (!meta || meta.format !== 'pharmasoins-vault-meta') {
          return sendJson(res, 400, { ok: false, code: 'meta-invalid' });
        }
        atomicWriteJson(metaPath, meta);
        broadcast('meta');
        return sendJson(res, 200, { ok: true });
      }
    }

    if (sub === '/manifest' && req.method === 'GET') {
      const inboxFiles = fs.existsSync(path.join(opts.dir, 'inbox'))
        ? fs.readdirSync(path.join(opts.dir, 'inbox')).filter((n) => SAFE_FILE_RE.test(n))
        : [];
      return sendJson(res, 200, {
        ok: true,
        updatedAt,
        hasSnapshot: fs.existsSync(snapPath),
        inboxCount: inboxFiles.length,
      });
    }

    if (sub === '/events' && req.method === 'GET') {
      const monthsParam = reqUrl.searchParams.get('months');
      const eventsDir = path.join(opts.dir, 'events');
      const requestedMonths = monthsParam
        ? monthsParam.split(',').map((m) => m.trim()).filter((m) => MONTH_DIR_RE.test(m))
        : (fs.existsSync(eventsDir)
          ? fs.readdirSync(eventsDir, { withFileTypes: true })
            .filter((d) => d.isDirectory() && MONTH_DIR_RE.test(d.name))
            .map((d) => d.name)
          : []);
      requestedMonths.sort();
      const files = [];
      for (const month of requestedMonths) {
        const monthDir = path.join(eventsDir, month);
        if (!fs.existsSync(monthDir)) continue;
        const entries = fs.readdirSync(monthDir).filter((n) => SAFE_FILE_RE.test(n)).sort();
        for (const entry of entries) files.push(`${month}/${entry}`);
      }
      return sendJson(res, 200, { ok: true, files });
    }

    const eventMatch = /^\/events\/(\d{4}-\d{2})\/([A-Za-z0-9._-]+\.(?:enc|json))$/.exec(sub);
    if (eventMatch) {
      const [, month, file] = eventMatch;
      if (!MONTH_DIR_RE.test(month) || !SAFE_FILE_RE.test(file) || file.includes('..')) {
        return sendJson(res, 400, { ok: false, code: 'path-invalid' });
      }
      const target = path.join(opts.dir, 'events', month, file);
      if (req.method === 'GET') {
        const sealed = readJsonIfExists(target);
        if (!sealed) return sendJson(res, 404, { ok: false, code: 'event-missing' });
        return sendJson(res, 200, { ok: true, sealed });
      }
      if (req.method === 'PUT') {
        if (fs.existsSync(target)) return sendJson(res, 200, { ok: true, existed: true });
        let sealed;
        try { sealed = await readJsonBody(req, 256 * 1024); } catch (err) {
          return sendJson(res, 400, { ok: false, code: err.message });
        }
        atomicWriteJson(target, sealed);
        broadcast('event', { file: `${month}/${file}` });
        return sendJson(res, 201, { ok: true });
      }
    }

    if (sub === '/snapshot') {
      if (req.method === 'GET') {
        const snapshot = readJsonIfExists(snapPath);
        if (!snapshot) return sendJson(res, 404, { ok: false, code: 'snapshot-missing' });
        return sendJson(res, 200, { ok: true, snapshot });
      }
      if (req.method === 'PUT') {
        let snapshot;
        try { snapshot = await readJsonBody(req, 6 * 1024 * 1024); } catch (err) {
          return sendJson(res, err.message === 'payload-too-large' ? 413 : 400, { ok: false, code: err.message });
        }
        atomicWriteJson(snapPath, snapshot);
        broadcast('snapshot', { revision: snapshot?.revision ?? null });
        return sendJson(res, 200, { ok: true });
      }
    }

    if (sub === '/inbox' && req.method === 'GET') {
      const inboxDir = path.join(opts.dir, 'inbox');
      const files = fs.existsSync(inboxDir)
        ? fs.readdirSync(inboxDir).filter((n) => SAFE_FILE_RE.test(n)).sort()
        : [];
      return sendJson(res, 200, { ok: true, files });
    }

    const inboxMatch = /^\/inbox\/([A-Za-z0-9._-]+\.(?:enc|json))$/.exec(sub);
    if (inboxMatch) {
      const file = decodeURIComponent(inboxMatch[1]);
      if (!SAFE_FILE_RE.test(file) || file.includes('..')) {
        return sendJson(res, 400, { ok: false, code: 'path-invalid' });
      }
      const target = path.join(opts.dir, 'inbox', file);
      if (req.method === 'GET') {
        const envelope = readJsonIfExists(target);
        if (!envelope) return sendJson(res, 404, { ok: false, code: 'inbox-missing' });
        return sendJson(res, 200, { ok: true, envelope });
      }
      if (req.method === 'PUT') {
        let envelope;
        try { envelope = await readJsonBody(req, 256 * 1024); } catch (err) {
          return sendJson(res, 400, { ok: false, code: err.message });
        }
        atomicWriteJson(target, envelope);
        broadcast('inbox', { file });
        return sendJson(res, 201, { ok: true });
      }
      if (req.method === 'DELETE') {
        try { fs.unlinkSync(target); } catch { /* already removed */ }
        return sendJson(res, 200, { ok: true });
      }
    }

    return sendJson(res, 404, { ok: false, code: 'not-found' });
  };

  const server = tlsCreds
    ? https.createServer({ cert: tlsCreds.cert, key: tlsCreds.key }, (req, res) => { void handler(req, res); })
    : http.createServer((req, res) => { void handler(req, res); });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, resolve);
  });

  const boundPort = server.address().port;
  const scheme = tlsCreds ? 'https' : 'http';
  const displayHost = opts.host === '0.0.0.0' ? '127.0.0.1' : opts.host;
  const origin = `${scheme}://${displayHost}:${boundPort}`;
  const lanUrls = lanIps.map((ip) => `${scheme}://${ip}:${boundPort}`);

  const close = () => new Promise((resolve) => {
    clearInterval(pingTimer);
    for (const client of sseClients) {
      try { client.end(); } catch { /* ignore */ }
    }
    sseClients.clear();
    server.closeAllConnections?.();
    server.close(() => resolve());
  });

  return { server, origin, port: boundPort, https: Boolean(tlsCreds), lanUrls, vaultDir: opts.dir, close };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadLocalEnv(ROOT);
  const cliOpts = parseCliArgs(process.argv.slice(2));
  const started = await startVaultServer(cliOpts);
  console.log(`PharmaSoins Vault LAN Server (${started.https ? 'HTTPS' : 'HTTP'})`);
  console.log(`Vault folder : ${started.vaultDir}`);
  console.log(`Local URL    : ${started.origin}/tableau`);
  if (started.lanUrls.length) {
    console.log(`LAN URLs     : ${started.lanUrls.map((u) => `${u}/tableau`).join(', ')}`);
  }
  const stop = async () => {
    await started.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
