#!/usr/bin/env node
/**
 * Builds the local SQLite FTS5 (+ optional local multilingual ONNX dense vectors)
 * bilingual hybrid search index (`data/hybrid-search.sqlite`) directly from the
 * canonical local Pharmasoins packs under `protocols/`.
 *
 * Zero external API calls, zero PHI, deterministic atomic swap.
 * Pass `--with-embeddings` (when `@huggingface/transformers` is installed on Oracle VPS)
 * to compute local 384-dim `Xenova/multilingual-e5-small` (q8) embeddings.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeHybridSearchIndex } from '../clinical/shared/hybrid-search-index.mjs';
import { PL67_DECISION_TREES } from '../clinical/shared/pl67-decision-trees.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_OUT = path.join(ROOT, 'data', 'hybrid-search.sqlite');
const DEFAULT_MODEL = 'Xenova/multilingual-e5-small';

function loc(v, lang) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  return String(v[lang] || v.fr || v.en || '');
}

function readJsonDir(relDir) {
  const dir = path.join(ROOT, relDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !f.endsWith('.template.json'))
    .sort()
    .map((file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
}

export function collectHybridSearchDocuments(root = ROOT) {
  const docs = [];
  const readFrom = (relDir) => {
    const dir = path.join(root, relDir);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
      .filter((f) => f.endsWith('.json') && !f.endsWith('.template.json'))
      .sort()
      .map((file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
  };

  // 1. Clinical protocols
  for (const p of readFrom('protocols/conditions')) {
    const meds = (p.therapeuticOptions || []).flatMap((opt) => [opt.medicationInn, opt.medicationName?.fr, opt.medicationName?.en]).filter(Boolean);
    const motifs = (p.clinicalPresentation?.motifs || []).flatMap((m) => [loc(m, 'fr'), loc(m, 'en')]);
    const redFlags = (p.redFlags || []).flatMap((r) => [loc(r.label || r.description, 'fr'), loc(r.label || r.description, 'en')]);
    docs.push({
      docId: `protocol:${p.id}`,
      kind: 'protocol',
      entityId: p.id,
      titleFr: loc(p.title, 'fr'),
      titleEn: loc(p.title, 'en'),
      body: [loc(p.description, 'fr'), loc(p.description, 'en'), ...motifs, ...redFlags].filter(Boolean).join(' '),
      keywords: [p.id, p.framework, p.category, ...(p.clinicalDomains || []), ...(p.searchTerms || []), ...meds].filter(Boolean).join(' '),
      updatedAt: p.provenance?.lastReviewedAt || p.effectiveDate || '',
    });
  }

  // 2. Clinical guidelines
  for (const g of readFrom('protocols/guidelines')) {
    const sectionText = [
      loc(g.summary, 'fr'),
      loc(g.summary, 'en'),
      ...(g.pharmacotherapy?.drugs || []).flatMap((d) => [d.inn, d.drugClass?.fr, d.drugClass?.en, d.name?.fr, d.name?.en]),
      ...(g.diagnosticCriteria || []).map((d) => loc(d.title || d.label, 'fr')),
    ].filter(Boolean);
    docs.push({
      docId: `guideline:${g.id}`,
      kind: 'guideline',
      entityId: g.id,
      titleFr: loc(g.title, 'fr'),
      titleEn: loc(g.title, 'en'),
      body: sectionText.join(' '),
      keywords: [g.id, g.clinicalDomain, g.framework, ...(g.relatedProtocolIds || []), ...(g.searchTerms || [])].filter(Boolean).join(' '),
      updatedAt: g.provenance?.lastReviewedAt || g.effectiveDate || '',
    });
  }

  // 3. Clinical evidence items
  for (const pack of readFrom('protocols/clinical-evidence')) {
    for (const item of pack.items || []) {
      const takeaways = (item.clinicalTakeaways || []).flatMap((t) => [loc(t, 'fr'), loc(t, 'en')]);
      docs.push({
        docId: `evidence:${item.id}`,
        kind: 'clinical-evidence',
        entityId: item.id,
        titleFr: loc(item.title, 'fr'),
        titleEn: loc(item.title, 'en'),
        body: [loc(item.summary, 'fr'), loc(item.summary, 'en'), ...takeaways].filter(Boolean).join(' '),
        keywords: [item.id, item.clinicalScope, item.sourceType, ...(item.conditions || []), ...(item.medications || []), ...(item.relatedProtocolIds || [])].filter(Boolean).join(' '),
        updatedAt: item.retrievedAt || item.publishedDate || '',
      });
    }
  }

  // 4. Drug references
  for (const pack of readFrom('protocols/drug-references')) {
    for (const entry of pack.entries || []) {
      docs.push({
        docId: `drug-ref:${entry.id}`,
        kind: 'drug-reference',
        entityId: entry.id,
        titleFr: `${entry.inn || ''} ${loc(entry.therapeuticClass, 'fr')}`.trim(),
        titleEn: `${entry.inn || ''} ${loc(entry.therapeuticClass, 'en')}`.trim(),
        body: [
          loc(entry.indicationSummary, 'fr'),
          loc(entry.indicationSummary, 'en'),
          loc(entry.boxedWarning, 'fr'),
          loc(entry.renalDosing, 'fr'),
          loc(entry.hepaticDosing, 'fr'),
        ].filter(Boolean).join(' '),
        keywords: [entry.id, entry.inn, ...(entry.brandNames || []), ...(entry.relatedProtocolIds || []), ...(entry.sampleDins || [])].filter(Boolean).join(' '),
        updatedAt: pack.provenance?.lastReviewedAt || pack.effectiveDate || '',
      });
    }
  }

  // 5. Drug interactions
  for (const pack of readFrom('protocols/drug-interactions')) {
    for (const pair of pack.interactions || []) {
      docs.push({
        docId: `interaction:${pair.id}`,
        kind: 'drug-interaction',
        entityId: pair.id,
        titleFr: `${pair.drugA || ''} + ${pair.drugB || ''}`.trim(),
        titleEn: `${pair.drugA || ''} + ${pair.drugB || ''}`.trim(),
        body: [loc(pair.mechanism, 'fr'), loc(pair.mechanism, 'en'), loc(pair.clinicalEffect, 'fr'), loc(pair.management, 'fr')].filter(Boolean).join(' '),
        keywords: [pair.id, pair.drugA, pair.drugB, pair.cluster, pair.severity, ...(pair.drugAAliases || []), ...(pair.drugBAliases || [])].filter(Boolean).join(' '),
        updatedAt: pack.effectiveDate || '',
      });
    }
  }

  // 6. Billing acts & decision trees
  for (const pack of readFrom('protocols/billing')) {
    for (const act of pack.acts || []) {
      docs.push({
        docId: `billing:${act.id}`,
        kind: 'billing-act',
        entityId: act.id,
        titleFr: loc(act.title, 'fr'),
        titleEn: loc(act.title, 'en'),
        body: [loc(act.description, 'fr'), loc(act.description, 'en'), loc(act.notes, 'fr')].filter(Boolean).join(' '),
        keywords: [act.id, act.category, act.legalInstrument, act.claimability, ...(act.rules || [])].filter(Boolean).join(' '),
        updatedAt: pack.effectiveDate || '',
      });
    }
  }
  for (const [id, tree] of Object.entries(PL67_DECISION_TREES)) {
    docs.push({
      docId: `decision-tree:${id}`,
      kind: 'decision-tree',
      entityId: id,
      titleFr: loc(tree.title, 'fr'),
      titleEn: loc(tree.title, 'en'),
      body: [loc(tree.description, 'fr'), loc(tree.description, 'en')].filter(Boolean).join(' '),
      keywords: [id, tree.framework, tree.category, tree.coverageRegime].filter(Boolean).join(' '),
      updatedAt: tree.effectiveDate || '',
    });
  }

  // 7. PIQ vaccines & Travel destinations
  for (const pack of readFrom('protocols/piq-vaccines')) {
    for (const v of pack.vaccines || []) {
      docs.push({
        docId: `piq:${v.id}`,
        kind: 'piq-vaccine',
        entityId: v.id,
        titleFr: loc(v.title || v.name, 'fr'),
        titleEn: loc(v.title || v.name, 'en'),
        body: [loc(v.indicationsSummary, 'fr'), loc(v.indicationsSummary, 'en')].filter(Boolean).join(' '),
        keywords: [v.id, v.piqCode, v.coverageCode, v.category, ...(v.commercialBrands || [])].filter(Boolean).join(' '),
        updatedAt: pack.effectiveDate || '',
      });
    }
  }
  for (const pack of readFrom('protocols/travel-destinations')) {
    for (const d of pack.destinations || []) {
      docs.push({
        docId: `travel:${d.id}`,
        kind: 'travel-destination',
        entityId: d.id,
        titleFr: loc(d.countryName || d.name, 'fr'),
        titleEn: loc(d.countryName || d.name, 'en'),
        body: [loc(d.malariaSummary, 'fr'), loc(d.yellowFeverSummary, 'fr'), loc(d.vectorRisks, 'fr')].filter(Boolean).join(' '),
        keywords: [d.id, d.iso2, d.malariaRisk, ...(d.recommendedVaccines || [])].filter(Boolean).join(' '),
        updatedAt: d.retrievedAt || pack.effectiveDate || '',
      });
    }
  }

  // 8. Practice notes (explicitly tagged as anecdotal-peer-note)
  for (const pack of readFrom('protocols/practice-notes')) {
    for (const n of pack.notes || []) {
      docs.push({
        docId: `practice-note:${n.id}`,
        kind: 'practice-note',
        entityId: n.id,
        titleFr: loc(n.title, 'fr'),
        titleEn: loc(n.title, 'en'),
        body: [loc(n.scenario, 'fr'), loc(n.practicalTakeaway, 'fr'), loc(n.officialCrossCheck, 'fr')].filter(Boolean).join(' '),
        keywords: [n.id, n.topic, ...(n.billingRules || []), ...(n.conditions || []), ...(n.medications || [])].filter(Boolean).join(' '),
        updatedAt: n.observedDate || pack.effectiveDate || '',
      });
    }
  }

  return docs;
}

async function computeLocalEmbeddings(docs, { modelId = DEFAULT_MODEL, cacheDir = null } = {}) {
  const { pipeline, env } = await import('@huggingface/transformers');
  if (cacheDir) env.cacheDir = cacheDir;
  env.allowLocalModels = true;
  const extractor = await pipeline('feature-extraction', modelId, { dtype: 'q8' });
  const embeddings = new Map();
  let dim = 0;
  const batchSize = 16;
  for (let i = 0; i < docs.length; i += batchSize) {
    const batch = docs.slice(i, i + batchSize);
    const inputs = batch.map((d) => {
      const txt = `passage: ${d.titleFr} | ${d.titleEn}. ${d.keywords}. ${d.body}`.slice(0, 1200);
      return txt;
    });
    const out = await extractor(inputs, { pooling: 'mean', normalize: true });
    const dims = out.dims; // [batch, dim]
    dim = dims[dims.length - 1];
    const flat = out.data;
    for (let j = 0; j < batch.length; j += 1) {
      const slice = flat.slice(j * dim, (j + 1) * dim);
      embeddings.set(batch[j].docId, Float32Array.from(slice));
    }
  }
  return { embeddings, embeddingDim: dim, embeddingModel: modelId };
}

function parseCliArgs(argv) {
  const out = {
    out: DEFAULT_OUT,
    withEmbeddings: false,
    model: DEFAULT_MODEL,
    cacheDir: process.env.PHARMASOINS_HF_CACHE_DIR || null,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) out.out = path.resolve(argv[++i]);
    else if (arg === '--with-embeddings') out.withEmbeddings = true;
    else if (arg === '--model' && argv[i + 1]) out.model = argv[++i];
    else if (arg === '--cache-dir' && argv[i + 1]) out.cacheDir = path.resolve(argv[++i]);
    else if (arg === '--json') out.json = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
  }
  return out;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/build-hybrid-search-index.mjs [--out <path>] [--with-embeddings] [--model <hf-id>] [--cache-dir <dir>] [--json]');
    process.exit(0);
  }
  const startedAt = Date.now();
  const docs = collectHybridSearchDocuments(ROOT);
  let embeddings = null;
  let embeddingDim = 0;
  let embeddingModel = null;

  if (opts.withEmbeddings) {
    const emb = await computeLocalEmbeddings(docs, { modelId: opts.model, cacheDir: opts.cacheDir });
    embeddings = emb.embeddings;
    embeddingDim = emb.embeddingDim;
    embeddingModel = emb.embeddingModel;
  }

  const res = writeHybridSearchIndex(opts.out, docs, { embeddings, embeddingModel, embeddingDim });
  const summary = {
    ok: true,
    ...res,
    elapsedMs: Date.now() - startedAt,
  };
  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`hybrid-search-index: wrote ${summary.docCount} docs (${summary.vectorCount} vectors, model=${summary.embeddingModel || 'none'}) to ${summary.dbPath} in ${summary.elapsedMs} ms`);
  }
}

const isMainModule = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  main().catch((err) => {
    console.error(`build-hybrid-search-index error: ${err?.message || String(err)}`);
    process.exit(1);
  });
}
