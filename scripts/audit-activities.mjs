#!/usr/bin/env node
// Clean-room copyright, provenance, and structural audit for the professional-activities asset.
// 12-word shingles are used: shorter windows match unavoidable regulatory wording, while
// 12+ consecutive matching words still catches copying of the Order's guides.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateProfessionalActivities, summarizeProfessionalActivities } from '../clinical/shared/activities.mjs';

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
  /\btous droits r[eé]serv[eé]s\b/i,
  /reproduction partielle/i,
  /\bisbn\b/i,
];

function stripUrls(text) {
  return String(text || '').replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim();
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

function buildShingles(tokens, n = 12) {
  const shingles = new Set();
  for (let i = 0; i <= tokens.length - n; i += 1) shingles.add(tokens.slice(i, i + n).join(' '));
  return shingles;
}

function collectStrings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const item of value) collectStrings(item, out);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) collectStrings(v, out);
  return out;
}

function loadCorpusShingles(corpusDir, shingleSize = 12) {
  const corpus = [];
  if (!corpusDir || !fs.existsSync(corpusDir)) return corpus;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(md|txt)$/i.test(entry.name)) {
        const tokens = tokenizeNormalized(stripUrls(fs.readFileSync(full, 'utf8')));
        corpus.push({ file: path.relative(corpusDir, full), shingles: buildShingles(tokens, shingleSize) });
      }
    }
  };
  walk(corpusDir);
  return corpus;
}

export function auditActivitiesDoc(doc, {
  fileLabel = 'activities',
  corpusShingles = [],
  maxOverlapShingles = 2,
  shingleSize = 12,
  protocolIds = new Set(),
  billingActIds = new Set(),
} = {}) {
  const errors = [];
  const warnings = [];
  const schemaRes = validateProfessionalActivities(doc);
  if (!schemaRes.ok) {
    return { file: fileLabel, id: doc?.id ?? null, ok: false, errors: schemaRes.errors.map((e) => `schema: ${e}`), warnings, overlapMatches: 0 };
  }

  for (const citation of doc.citations ?? []) {
    try {
      const host = new URL(citation.url).hostname.toLowerCase();
      if (FORBIDDEN_BASE_DOMAINS.some((base) => host === base || host.endsWith(`.${base}`))) {
        errors.push(`citations: host "${host}" is forbidden (reconstruct from primary sources)`);
      }
    } catch {
      errors.push(`citations: invalid URL "${citation.url}"`);
    }
  }

  const allText = collectStrings(doc).join('\n');
  for (const re of FORBIDDEN_BOILERPLATE_PATTERNS) {
    if (re.test(allText)) errors.push(`clean-room: forbidden boilerplate match (${re})`);
  }

  let overlaps = 0;
  if (corpusShingles.length > 0) {
    const tokens = tokenizeNormalized(
      collectStrings({ activities: doc.activities, disclaimer: doc.disclaimer, description: doc.description }).join(' '),
    );
    const shingles = buildShingles(tokens, shingleSize);
    for (const corpusDoc of corpusShingles) {
      let matched = 0;
      for (const shingle of shingles) if (corpusDoc.shingles.has(shingle)) matched += 1;
      if (matched > overlaps) overlaps = matched;
    }
    if (overlaps > maxOverlapShingles) {
      errors.push(`clean-room: ${overlaps} matching ${shingleSize}-word shingles with corpus (limit ${maxOverlapShingles})`);
    }
  }

  for (const act of doc.activities ?? []) {
    for (const protoId of act.relatedProtocolIds ?? []) {
      if (protocolIds.size > 0 && !protocolIds.has(protoId)) {
        errors.push(`activities[${act.id}].relatedProtocolIds: unknown protocol "${protoId}"`);
      }
    }
    for (const billingId of act.relatedBillingActIds ?? []) {
      if (billingActIds.size > 0 && !billingActIds.has(billingId)) {
        errors.push(`activities[${act.id}].relatedBillingActIds: unknown billing act "${billingId}"`);
      }
    }
    if (act.status === 'authorized' && !(act.conditions ?? []).length) {
      warnings.push(`activities[${act.id}]: authorized activity without explicit conditions`);
    }
    if (act.status === 'authorized-future' && !act.effectiveDate) {
      warnings.push(`activities[${act.id}]: future activity without a target effective date`);
    }
  }

  return {
    file: fileLabel,
    id: doc.id,
    ok: errors.length === 0,
    errors,
    warnings,
    overlapMatches: overlaps,
    summary: summarizeProfessionalActivities(doc),
  };
}

export function auditAllActivities({ root = ROOT, privateCorpusDir = null, maxOverlapShingles = 2, shingleSize = 12 } = {}) {
  const dir = path.join(root, 'protocols', 'activities');
  if (!fs.existsSync(dir)) return { ok: false, totalFiles: 0, passedFiles: 0, failedFiles: 0, failures: [], warnings: [] };

  const protocolIds = new Set();
  const condDir = path.join(root, 'protocols', 'conditions');
  if (fs.existsSync(condDir)) {
    for (const file of fs.readdirSync(condDir).filter((f) => f.endsWith('.json'))) {
      try {
        protocolIds.add(JSON.parse(fs.readFileSync(path.join(condDir, file), 'utf8')).id);
      } catch { /* ignore malformed files here; validate-protocols reports them */ }
    }
  }

  const billingActIds = new Set();
  const billingDir = path.join(root, 'protocols', 'billing');
  if (fs.existsSync(billingDir)) {
    for (const file of fs.readdirSync(billingDir).filter((f) => f.endsWith('.json'))) {
      try {
        const schedule = JSON.parse(fs.readFileSync(path.join(billingDir, file), 'utf8'));
        for (const act of schedule.acts ?? []) billingActIds.add(act.id);
      } catch { /* ignore */ }
    }
  }

  const corpusShingles = loadCorpusShingles(privateCorpusDir, shingleSize);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith('.template.json')).sort();
  const results = [];
  for (const file of files) {
    let doc;
    try {
      doc = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    } catch (err) {
      results.push({ file, ok: false, errors: [err.message], warnings: [], overlapMatches: 0 });
      continue;
    }
    results.push(auditActivitiesDoc(doc, {
      fileLabel: `protocols/activities/${file}`,
      corpusShingles,
      maxOverlapShingles,
      shingleSize,
      protocolIds,
      billingActIds,
    }));
  }

  const failures = results.filter((r) => !r.ok);
  const warnings = results.flatMap((r) => (r.warnings ?? []).map((w) => `${r.file}: ${w}`));
  return {
    ok: failures.length === 0,
    totalFiles: results.length,
    passedFiles: results.length - failures.length,
    failedFiles: failures.length,
    privateCorpusDocsLoaded: corpusShingles.length,
    failures,
    warnings,
    results,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opts = { summary: false, privateCorpusDir: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--summary') opts.summary = true;
    else if (argv[i] === '--private-corpus' && argv[i + 1]) opts.privateCorpusDir = argv[++i];
  }
  const report = auditAllActivities({ privateCorpusDir: opts.privateCorpusDir });
  if (opts.summary) {
    console.log(JSON.stringify({
      ok: report.ok,
      totalFiles: report.totalFiles,
      passedFiles: report.passedFiles,
      failedFiles: report.failedFiles,
      privateCorpusDocsLoaded: report.privateCorpusDocsLoaded,
      failures: report.failures,
      warnings: report.warnings,
    }, null, 2));
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
  if (!report.ok) process.exitCode = 1;
}
