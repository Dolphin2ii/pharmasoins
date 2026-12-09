#!/usr/bin/env node
// Clean-room copyright, provenance, cross-reference, and structural audit for Pharmasoins clinical guidelines.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateClinicalGuideline } from '../clinical/shared/guidelines.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const FORBIDDEN_BASE_DOMAINS = [
  'reclamacie.com',
  'appsq.org',
  'abcpq.ca',
  'vigilance.ca',
  'rxvigilance.com',
  'cps.pharmacists.ca',
  'e-therapeutics.ca',
  'uptodate.com',
  'mdbriefcase.com',
  'journaldesfemmes.fr',
  'passeportsante.net',
  'eatingwell.com',
  'hygieacademie.com',
  'soscuisine.com',
];

const FORBIDDEN_BOILERPLATE_PATTERNS = [
  /reclamacie/i,
  /\bappsq\b/i,
  /association professionnelle des pharmaciens salari/i,
  /rqp[-\s]?gmf/i,
  /r[eé]seau qu[eé]b[eé]cois des pharmaciens gmf/i,
  /vigilance sant[eé]/i,
  /rx\s*vigilance/i,
  /\buptodate\b/i,
  /association des banni[eè]res/i,
  /\btous droits r[eé]serv[eé]s\b/i,
  /compendium des produits et sp[eé]cialit[eé]s pharmaceutiques/i,
  /md\s*briefcase/i,
];

function isForbiddenHost(host) {
  const lower = String(host || '').toLowerCase();
  return FORBIDDEN_BASE_DOMAINS.some((base) => lower === base || lower.endsWith(`.${base}`));
}

function stripUrls(text) {
  let body = String(text || '').replace(/^---[\s\S]*?---\s*/m, '');
  body = body.replace(/https?:\/\/\S+/g, ' ');
  body = body.replace(/\[[^\]]+\]\([^)]+\)/g, ' ');
  return body;
}

function tokenizeNormalized(text) {
  return String(text || '')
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

function extractGuidelineProseForAudit(guideline) {
  const copy = structuredClone(guideline);
  delete copy.citations;
  delete copy.publicPatientResources;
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
        const tokens = tokenizeNormalized(stripUrls(raw));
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

function auditSingleGuideline(
  guideline,
  fileLabel,
  catalogIds,
  protocolIds,
  corpusShingles,
  { maxOverlapShingles = 2, shingleSize = 8 } = {},
) {
  const errors = [];
  const warnings = [];

  const schemaRes = validateClinicalGuideline(guideline);
  if (!schemaRes.ok) {
    errors.push(...schemaRes.errors.map((e) => `schema: ${e}`));
    return { file: fileLabel, id: guideline?.id ?? null, ok: false, errors, warnings, overlapMatches: 0, matchedShingles: [] };
  }

  for (const [sectionName, urlEntries] of [
    ['citations', guideline.citations ?? []],
    ['publicPatientResources', guideline.publicPatientResources ?? []],
  ]) {
    for (const entry of urlEntries) {
      try {
        const host = new URL(entry.url).hostname.toLowerCase();
        if (isForbiddenHost(host)) {
          errors.push(`${sectionName}: host "${host}" is forbidden (reconstruct clean-room from primary sources)`);
        }
      } catch {
        errors.push(`${sectionName}: invalid URL "${entry.url}"`);
      }
    }
  }

  const allText = collectStrings(guideline).join('\n');
  for (const re of FORBIDDEN_BOILERPLATE_PATTERNS) {
    if (re.test(allText)) {
      errors.push(`clean-room: forbidden third-party boilerplate/brand match (${re})`);
    }
  }

  if (protocolIds.size > 0) {
    const seenProtos = new Set();
    for (const protoId of guideline.relatedProtocolIds ?? []) {
      if (seenProtos.has(protoId)) errors.push(`relatedProtocolIds: duplicate id "${protoId}"`);
      seenProtos.add(protoId);
      if (!protocolIds.has(protoId)) {
        errors.push(`relatedProtocolIds: unknown protocol id "${protoId}"`);
      }
    }
  }

  if (Array.isArray(guideline.externalCatalogRefs)) {
    const seen = new Set();
    for (const refId of guideline.externalCatalogRefs) {
      if (seen.has(refId)) errors.push(`externalCatalogRefs: duplicate id "${refId}"`);
      seen.add(refId);
      if (catalogIds.size > 0 && !catalogIds.has(refId)) {
        errors.push(`externalCatalogRefs: unknown catalog id "${refId}"`);
      }
    }
  }

  if (guideline.verificationStatus === 'draft-template') {
    warnings.push('guideline still marked verificationStatus="draft-template"');
  }
  if (guideline.provenance?.humanVerification !== 'unverified' && guideline.verificationStatus !== 'pharmacist-verified') {
    errors.push('provenance.humanVerification cannot claim verified unless verificationStatus is pharmacist-verified');
  }

  let maxMatches = 0;
  let maxMatchFile = null;
  let maxMatchedShingles = [];
  if (corpusShingles.length > 0) {
    const tokens = tokenizeNormalized(extractGuidelineProseForAudit(guideline));
    const guidelineShingles = buildShingles(tokens, shingleSize);
    for (const doc of corpusShingles) {
      const matched = [];
      for (const sh of guidelineShingles) {
        if (doc.shingles.has(sh)) matched.push(sh);
      }
      if (matched.length > maxMatches) {
        maxMatches = matched.length;
        maxMatchFile = doc.file;
        maxMatchedShingles = matched.slice(0, 10);
      }
    }
    if (maxMatches > maxOverlapShingles) {
      const sample = maxMatchedShingles.slice(0, 3).map((s) => `"${s}"`).join('; ');
      errors.push(`clean-room: ${maxMatches} matching ${shingleSize}-word shingles with private corpus file "${maxMatchFile}" (limit ${maxOverlapShingles}) [${sample}]`);
    }
  }

  return {
    file: fileLabel,
    id: guideline.id,
    schemaVersion: guideline.schemaVersion,
    ok: errors.length === 0,
    errors,
    warnings,
    overlapMatches: maxMatches,
    overlapSource: maxMatchFile,
    matchedShingles: maxMatchedShingles,
  };
}

/**
 * Audit all guideline JSON files under protocols/guidelines for schema validity, primary
 * citations, zero third-party boilerplate, protocol/catalog links, and private-corpus overlap.
 */
export function auditAllGuidelines({
  root = ROOT,
  privateCorpusDir = null,
  maxOverlapShingles = 2,
  shingleSize = 8,
} = {}) {
  const guidelinesDir = path.join(root, 'protocols', 'guidelines');
  const condDir = path.join(root, 'protocols', 'conditions');
  const catalogPath = path.join(root, 'protocols', 'references-catalog.json');

  const catalogIds = new Set();
  if (fs.existsSync(catalogPath)) {
    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    for (const ref of catalog.references ?? []) {
      if (ref?.id) catalogIds.add(ref.id);
    }
  }

  const protocolIds = new Set();
  if (fs.existsSync(condDir)) {
    for (const file of fs.readdirSync(condDir).filter((f) => f.endsWith('.json') && !f.endsWith('.template.json'))) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(condDir, file), 'utf8'));
        if (parsed?.id) protocolIds.add(parsed.id);
      } catch {
        // Ignore malformed unrelated condition files here; validate-protocols reports them.
      }
    }
  }

  const corpusShingles = loadPrivateCorpusShingles(privateCorpusDir, shingleSize);
  const files = fs.existsSync(guidelinesDir)
    ? fs.readdirSync(guidelinesDir).filter((f) => f.endsWith('.json') && !f.endsWith('.template.json')).sort()
    : [];

  const results = [];
  for (const file of files) {
    const full = path.join(guidelinesDir, file);
    const label = `protocols/guidelines/${file}`;
    try {
      const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
      results.push(auditSingleGuideline(parsed, label, catalogIds, protocolIds, corpusShingles, { maxOverlapShingles, shingleSize }));
    } catch (err) {
      results.push({ file: label, id: null, ok: false, errors: [err.message], warnings: [], overlapMatches: 0, matchedShingles: [] });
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
  const report = auditAllGuidelines(opts);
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
