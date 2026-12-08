// Clean-room copyright, provenance, and structural audit for Pharmasoins clinical protocols.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROTOCOL_V2_SCHEMA_VERSION, validateClinicalProtocol } from '../clinical/shared/protocols.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const FORBIDDEN_CITATION_HOSTS = new Set([
  'abcpq.ca',
  'www.abcpq.ca',
  'reclamacie.com',
  'www.reclamacie.com',
  'appsq.org',
  'www.appsq.org',
  'vigilance.ca',
  'www.vigilance.ca',
  'rxvigilance.com',
  'www.rxvigilance.com',
  'cps.pharmacists.ca',
]);

const FORBIDDEN_BOILERPLATE_PATTERNS = [
  /association des banni[eè]res et des cha[iî]nes/i,
  /cet algorithme peut [eê]tre reproduit/i,
  /\btous droits r[eé]serv[eé]s\b/i,
  /\bvigilance sant[eé]\b/i,
  /compendium des produits et sp[eé]cialit[eé]s pharmaceutiques/i,
  /\breclamacie\b/i,
];

function stripFrontmatterAndUrls(text) {
  let body = text.replace(/^---[\s\S]*?---\s*/m, '');
  body = body.replace(/https?:\/\/\S+/g, ' ');
  body = body.replace(/\[[^\]]+\]\([^)]+\)/g, ' ');
  return body;
}

function tokenizeNormalized(text) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function buildShingles(tokens, n = 8) {
  const shingles = new Set();
  for (let i = 0; i <= tokens.length - n; i += 1) {
    shingles.add(tokens.slice(i, i + n).join(' '));
  }
  return shingles;
}

function collectStrings(value, out = []) {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectStrings(v, out);
  }
  return out;
}

function extractProtocolProseForAudit(protocol) {
  const copy = structuredClone(protocol);
  delete copy.citations;
  delete copy.externalCatalogRefs;
  delete copy.provenance;
  delete copy.id;
  delete copy.schemaVersion;
  return collectStrings(copy).join(' ');
}

function loadPrivateCorpusShingles(corpusDir, shingleSize = 8) {
  const corpus = [];
  if (!corpusDir || !fs.existsSync(corpusDir)) return corpus;

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(md|txt)$/i.test(entry.name)) {
        const raw = fs.readFileSync(full, 'utf8');
        const tokens = tokenizeNormalized(stripFrontmatterAndUrls(raw));
        corpus.push({
          file: path.relative(corpusDir, full),
          shingles: buildShingles(tokens, shingleSize),
        });
      }
    }
  }
  walk(corpusDir);
  return corpus;
}

function auditSingleProtocol(protocol, fileLabel, catalogIds, corpusShingles, { maxOverlapShingles = 2, shingleSize = 8 } = {}) {
  const errors = [];
  const warnings = [];

  const schemaRes = validateClinicalProtocol(protocol);
  if (!schemaRes.ok) {
    errors.push(...schemaRes.errors.map((e) => `schema: ${e}`));
    return { file: fileLabel, id: protocol?.id ?? null, ok: false, errors, warnings, overlapMatches: 0 };
  }

  for (const c of protocol.citations ?? []) {
    try {
      const host = new URL(c.url).hostname.toLowerCase();
      if (FORBIDDEN_CITATION_HOSTS.has(host)) {
        errors.push(`citations: host "${host}" is forbidden in primary citations[] (use externalCatalogRefs for tool links)`);
      }
    } catch {
      errors.push(`citations: invalid URL "${c.url}"`);
    }
  }

  const allText = collectStrings(protocol).join('\n');
  for (const re of FORBIDDEN_BOILERPLATE_PATTERNS) {
    if (re.test(allText)) {
      errors.push(`clean-room: forbidden third-party boilerplate/brand match (${re})`);
    }
  }

  if (Array.isArray(protocol.externalCatalogRefs)) {
    const seen = new Set();
    for (const refId of protocol.externalCatalogRefs) {
      if (seen.has(refId)) errors.push(`externalCatalogRefs: duplicate id "${refId}"`);
      seen.add(refId);
      if (catalogIds.size > 0 && !catalogIds.has(refId)) {
        errors.push(`externalCatalogRefs: unknown catalog id "${refId}"`);
      }
    }
  }

  if (protocol.schemaVersion === PROTOCOL_V2_SCHEMA_VERSION) {
    if (protocol.verificationStatus === 'draft-template') {
      warnings.push('v2 protocol still marked verificationStatus="draft-template"');
    }
    if (protocol.provenance?.humanVerification !== 'unverified' && protocol.verificationStatus !== 'pharmacist-verified') {
      errors.push('provenance.humanVerification cannot claim verified unless verificationStatus is pharmacist-verified');
    }
    const usesRedFlagSeverity = (cond, severity) => {
      if (!cond || typeof cond !== 'object') return false;
      if (cond.redFlagSeverity === severity) return true;
      if (Array.isArray(cond.any) && cond.any.some((c) => usesRedFlagSeverity(c, severity))) return true;
      if (Array.isArray(cond.all) && cond.all.some((c) => usesRedFlagSeverity(c, severity))) return true;
      return false;
    };
    for (const node of protocol.decisionTree ?? []) {
      if (usesRedFlagSeverity(node?.when, 'urgent-911') && node?.outcome !== 'urgent-911') {
        errors.push(`decisionTree.${node?.id || '?'}: urgent-911 red-flag node must emit outcome "urgent-911"`);
      }
    }
  }

  let maxMatches = 0;
  let maxMatchFile = null;
  if (corpusShingles.length > 0) {
    const tokens = tokenizeNormalized(extractProtocolProseForAudit(protocol));
    const protoShingles = buildShingles(tokens, shingleSize);
    for (const doc of corpusShingles) {
      let count = 0;
      for (const sh of protoShingles) {
        if (doc.shingles.has(sh)) count += 1;
      }
      if (count > maxMatches) {
        maxMatches = count;
        maxMatchFile = doc.file;
      }
    }
    if (maxMatches > maxOverlapShingles) {
      errors.push(`clean-room: ${maxMatches} matching ${shingleSize}-word shingles with private corpus file "${maxMatchFile}" (limit ${maxOverlapShingles})`);
    }
  }

  return {
    file: fileLabel,
    id: protocol.id,
    schemaVersion: protocol.schemaVersion,
    ok: errors.length === 0,
    errors,
    warnings,
    overlapMatches: maxMatches,
    overlapSource: maxMatchFile,
  };
}

/**
 * Audit all protocol condition JSON files for schema validity, primary citations,
 * zero third-party boilerplate, catalog link integrity, and optional private-corpus overlap.
 */
export function auditAllProtocols({
  root = ROOT,
  privateCorpusDir = null,
  maxOverlapShingles = 2,
  shingleSize = 8,
} = {}) {
  const condDir = path.join(root, 'protocols', 'conditions');
  const catalogPath = path.join(root, 'protocols', 'references-catalog.json');
  const catalogIds = new Set();

  if (fs.existsSync(catalogPath)) {
    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    for (const ref of catalog.references ?? []) {
      if (ref?.id) catalogIds.add(ref.id);
    }
  }

  const corpusShingles = loadPrivateCorpusShingles(privateCorpusDir, shingleSize);
  const files = fs.existsSync(condDir)
    ? fs.readdirSync(condDir).filter((f) => f.endsWith('.json')).sort()
    : [];

  const results = [];
  for (const file of files) {
    const full = path.join(condDir, file);
    const label = `protocols/conditions/${file}`;
    try {
      const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
      results.push(auditSingleProtocol(parsed, label, catalogIds, corpusShingles, { maxOverlapShingles, shingleSize }));
    } catch (err) {
      results.push({ file: label, id: null, ok: false, errors: [err.message], warnings: [], overlapMatches: 0 });
    }
  }

  const failed = results.filter((r) => !r.ok);
  return {
    ok: failed.length === 0,
    totalFiles: results.length,
    passedFiles: results.length - failed.length,
    failedFiles: failed.length,
    privateCorpusDocsLoaded: corpusShingles.length,
    results,
  };
}

function parseCliArgs(argv) {
  const opts = { privateCorpusDir: null, maxOverlapShingles: 2, summaryOnly: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--private-corpus' && argv[i + 1]) {
      opts.privateCorpusDir = argv[++i];
    } else if (arg === '--max-overlap' && argv[i + 1]) {
      opts.maxOverlapShingles = Number(argv[++i]);
    } else if (arg === '--summary') {
      opts.summaryOnly = true;
    }
  }
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseCliArgs(process.argv.slice(2));
  const report = auditAllProtocols(opts);
  const out = opts.summaryOnly
    ? {
        ok: report.ok,
        totalFiles: report.totalFiles,
        passedFiles: report.passedFiles,
        failedFiles: report.failedFiles,
        privateCorpusDocsLoaded: report.privateCorpusDocsLoaded,
        failures: report.results.filter((r) => !r.ok),
        warnings: report.results.filter((r) => r.warnings.length > 0).map((r) => ({ file: r.file, warnings: r.warnings })),
      }
    : report;
  console.log(JSON.stringify(out, null, 2));
  if (!report.ok) process.exitCode = 1;
}
