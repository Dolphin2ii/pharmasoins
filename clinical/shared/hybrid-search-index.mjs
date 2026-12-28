// Local bilingual (FR/EN) hybrid BM25 (SQLite FTS5) + dense vector (RRF) search index
// for Pharmasoins reference entities. Zero external API calls, zero PHI permitted.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { INTAKE_PHI } from '../../scripts/curate.mjs';

export const HYBRID_INDEX_SCHEMA_VERSION = 'pharmasoins-hybrid-search-v1';

// Quebec retail pharmacy colloquialisms & FR<->EN clinical synonyms for BM25 recall.
export const QUEBEC_CLINICAL_SYNONYMS = Object.freeze([
  ['brule estomac', 'rgo reflux pyrosis gastro oesophagien ipp pantoprazole'],
  ['brulements estomac', 'rgo reflux pyrosis gastro oesophagien ipp pantoprazole'],
  ['brulures estomac', 'rgo reflux pyrosis gastro oesophagien ipp pantoprazole'],
  ['heartburn', 'gerd rgo reflux ppi pantoprazole'],
  ['bouton fievre', 'herpes labial feu sauvage valacyclovir acyclovir'],
  ['feu sauvage', 'herpes labial bouton fievre valacyclovir acyclovir'],
  ['cold sore', 'herpes labial valacyclovir acyclovir'],
  ['pilule lendemain', 'contraception urgence cou levonorgestrel ulipristal'],
  ['morning after', 'emergency contraception levonorgestrel ulipristal'],
  ['mal gorge', 'pharyngite amygdalite streptocoque centor penicilline amoxicilline'],
  ['sore throat', 'pharyngitis strep centor amoxicillin'],
  ['infection urinaire', 'cystite itu nitrofurantoine fosfomycine trimethoprime'],
  ['brulure uriner', 'cystite itu infection urinaire dysurie'],
  ['urinary tract infection', 'uti cystitis nitrofurantoin fosfomycin'],
  ['infection vaginale', 'vaginite candidose mycose fluconazole clotrimazole'],
  ['yeast infection', 'vulvovaginal candidiasis fluconazole clotrimazole'],
  ['zona', 'herpes zoster shingrix valacyclovir'],
  ['shingles', 'herpes zoster zona shingrix valacyclovir'],
  ['oeil rose', 'conjonctivite allergique bacterienne virale'],
  ['pink eye', 'conjunctivitis allergic bacterial viral'],
  ['poux', 'pediculose permethrine dimethicone'],
  ['lice', 'pediculosis permethrin dimethicone'],
  ['gale', 'scabies permethrine'],
  ['mal voyageur', 'diarrhee voyageur tourista azithromycine loperamide'],
  ['tourista', 'diarrhee voyageur travelers diarrhea azithromycine'],
  ['mal transports', 'cinetose dimenhydrinate scopolamine'],
  ['motion sickness', 'cinetose dimenhydrinate scopolamine'],
  ['baisse sucre', 'hypoglycemie diabete glucagon dextrose'],
  ['tension arterielle', 'hypertension hta pression arterielle'],
  ['blood pressure', 'hypertension hta'],
  ['cholesterol', 'dyslipidemie statine ldl atorvastatine rosuvastatine'],
  ['eclaircir sang', 'anticoagulotherapie warfarine apixaban rivaroxaban dabigatran'],
  ['blood thinner', 'anticoagulation warfarin apixaban rivaroxaban doac'],
  ['arret tabac', 'cessation tabagique tabagisme varenicline nicotine bupropion'],
  ['quit smoking', 'smoking cessation varenicline nicotine bupropion'],
  ['allergies saisonnieres', 'rhinite allergique antihistaminique cetirizine'],
  ['hay fever', 'allergic rhinitis antihistamine cetirizine'],
  ['crise goutte', 'goutte colchicine allopurinol ains'],
  ['acne', 'acne vulgaire adapalene peroxyde benzoyle doxycycline'],
  ['eczema', 'dermatite atopique corticosteroide topique hydrocortisone'],
  ['allaitement', 'lactation lait maternel lactmed'],
  ['grossesse', 'enceinte teratogene grossesse'],
  ['pregnancy', 'grossesse teratogen'],
  ['insuffisance renale', 'rein dfge clcr cockcroft sadmans'],
  ['kidney', 'renal egfr crcl cockcroft sadmans'],
  ['foie', 'hepatique cirrhose child pugh'],
  ['ecraser comprime', 'do not crush broyer tube enteral'],
  ['inhalateur', 'pompe asthme mpoc turbuhaler ellipta diskus'],
  ['vaccin', 'vaccination piq immunisation'],
  ['rappel medicament', 'alerte securite sante canada recall'],
]);

export function normalizeSearchText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/\u0153/giu, 'oe')
    .replace(/\u00e6/giu, 'ae')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function assertNoPhiQuery(query) {
  const s = String(query || '').trim();
  if (!s) return '';
  if (INTAKE_PHI.test(s)) {
    throw new Error('Patient-identifying information is not accepted in hybrid search query');
  }
  return s;
}

export function expandQuebecFtsTokens(rawQuery) {
  const norm = normalizeSearchText(rawQuery);
  if (!norm) return [];
  const compactNorm = norm
    .replace(/\b(?:d|l|de|du|des|la|le|les|a|au|aux|en|un|une)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = new Set(
    norm
      .split(/[\s-]+/)
      .filter((t) => t.length >= 2 && !/^(?:de|du|des|la|le|les|un|une|et|ou|en|au|aux|pour|par|sur|avec|sans|the|and|for|with|from|that|this)$/.test(t)),
  );
  for (const [phrase, expansion] of QUEBEC_CLINICAL_SYNONYMS) {
    if (norm.includes(phrase) || (compactNorm && compactNorm.includes(phrase))) {
      for (const t of expansion.split(/\s+/)) {
        if (t.length >= 2) tokens.add(t);
      }
    }
  }
  return [...tokens].slice(0, 24);
}

export function buildSafeFtsMatchQuery(rawQuery) {
  const tokens = expandQuebecFtsTokens(rawQuery);
  if (tokens.length === 0) return null;
  // Prefix-match terms >= 4 chars for French/English morphological recall (e.g. diabet* matches diabete/diabetes).
  return tokens
    .map((t) => (t.length >= 4 ? `"${t}"*` : `"${t}"`))
    .join(' OR ');
}

export function encodeFloat32Vector(vec) {
  const arr = vec instanceof Float32Array ? vec : Float32Array.from(vec);
  let normSq = 0;
  for (let i = 0; i < arr.length; i += 1) normSq += arr[i] * arr[i];
  const invNorm = normSq > 0 ? 1 / Math.sqrt(normSq) : 1;
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i += 1) out[i] = arr[i] * invNorm;
  return Buffer.from(out.buffer, out.byteOffset, out.byteLength);
}

export function decodeFloat32Vector(buf) {
  if (!buf || buf.byteLength === 0 || buf.byteLength % 4 !== 0) return null;
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const copy = u8.slice();
  return new Float32Array(copy.buffer);
}

export function dotProduct(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i];
  return sum;
}

/**
 * Create/overwrite an atomic hybrid SQLite FTS5 (+ optional vector) index file.
 */
export function writeHybridSearchIndex(dbPath, docs, {
  embeddings = null,
  embeddingModel = null,
  embeddingDim = 0,
} = {}) {
  const resolved = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmpPath = `${resolved}.tmp.${process.pid}.${Date.now()}`;
  const db = new DatabaseSync(tmpPath);
  let vectorCount = 0;
  try {
    db.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE docs (
        doc_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        title_fr TEXT NOT NULL,
        title_en TEXT NOT NULL,
        body TEXT NOT NULL,
        keywords TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE docs_fts USING fts5(
        doc_id UNINDEXED,
        kind UNINDEXED,
        title_fr,
        title_en,
        body,
        keywords,
        tokenize='unicode61 remove_diacritics 2'
      );
      CREATE TABLE doc_vectors (
        doc_id TEXT PRIMARY KEY,
        vec BLOB NOT NULL
      );
      CREATE INDEX idx_docs_kind ON docs(kind);
    `);

    const insDoc = db.prepare(
      'INSERT OR REPLACE INTO docs (doc_id, kind, entity_id, title_fr, title_en, body, keywords, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const insFts = db.prepare(
      'INSERT INTO docs_fts (doc_id, kind, title_fr, title_en, body, keywords) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const insVec = db.prepare('INSERT OR REPLACE INTO doc_vectors (doc_id, vec) VALUES (?, ?)');
    const insMeta = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');

    db.exec('BEGIN');
    const nowIso = new Date().toISOString();
    for (const doc of docs) {
      const docId = String(doc.docId || `${doc.kind}:${doc.entityId}`);
      const kind = String(doc.kind || 'unknown');
      const entityId = String(doc.entityId || docId);
      const titleFr = String(doc.titleFr || '').slice(0, 400);
      const titleEn = String(doc.titleEn || '').slice(0, 400);
      const body = String(doc.body || '').slice(0, 4000);
      const keywords = String(doc.keywords || '').slice(0, 1200);
      const updatedAt = String(doc.updatedAt || nowIso);

      insDoc.run(docId, kind, entityId, titleFr, titleEn, body, keywords, updatedAt);
      insFts.run(docId, kind, titleFr, titleEn, body, keywords);

      const vec = embeddings instanceof Map ? embeddings.get(docId) : embeddings?.[docId];
      if (vec && vec.length > 0) {
        insVec.run(docId, encodeFloat32Vector(vec));
        vectorCount += 1;
      }
    }
    insMeta.run('schemaVersion', HYBRID_INDEX_SCHEMA_VERSION);
    insMeta.run('builtAt', nowIso);
    insMeta.run('docCount', String(docs.length));
    insMeta.run('vectorCount', String(vectorCount));
    insMeta.run('embeddingModel', embeddingModel ? String(embeddingModel) : '');
    insMeta.run('embeddingDim', String(embeddingDim || 0));
    db.exec('COMMIT');
    db.exec("INSERT INTO docs_fts(docs_fts) VALUES('optimize')");
  } finally {
    db.close();
  }

  fs.renameSync(tmpPath, resolved);
  return {
    dbPath: resolved,
    docCount: docs.length,
    vectorCount,
    embeddingModel: embeddingModel || null,
    embeddingDim: embeddingDim || 0,
  };
}

/**
 * Reusable read-only hybrid search handle with lazy mtime reload & in-memory vector cache.
 */
export class HybridSearchReader {
  constructor(dbPath, { embedQuery = null } = {}) {
    this.dbPath = path.resolve(dbPath);
    this.embedQuery = typeof embedQuery === 'function' ? embedQuery : null;
    this.db = null;
    this.mtimeMs = 0;
    this.lastStatCheck = 0;
    this.meta = {};
    this.vectors = []; // [{ docId, kind, entityId, titleFr, titleEn, vec }]
  }

  close() {
    if (this.db) {
      try { this.db.close(); } catch { /* ignore */ }
      this.db = null;
    }
    this.vectors = [];
    this.mtimeMs = 0;
  }

  ensureLoaded() {
    const now = Date.now();
    if (this.db && now - this.lastStatCheck < 10_000) return true;
    this.lastStatCheck = now;
    if (!fs.existsSync(this.dbPath)) {
      this.close();
      return false;
    }
    const stat = fs.statSync(this.dbPath);
    if (this.db && stat.mtimeMs === this.mtimeMs) return true;

    this.close();
    const db = new DatabaseSync(this.dbPath, { readOnly: true });
    const metaRows = db.prepare('SELECT key, value FROM meta').all();
    const meta = Object.fromEntries(metaRows.map((r) => [r.key, r.value]));
    const vectors = [];
    if (Number(meta.vectorCount || 0) > 0) {
      const vecRows = db.prepare(`
        SELECT d.doc_id, d.kind, d.entity_id, d.title_fr, d.title_en, v.vec
        FROM doc_vectors v
        JOIN docs d ON d.doc_id = v.doc_id
      `).all();
      for (const r of vecRows) {
        const vec = decodeFloat32Vector(r.vec);
        if (vec) {
          vectors.push({
            docId: r.doc_id,
            kind: r.kind,
            entityId: r.entity_id,
            titleFr: r.title_fr,
            titleEn: r.title_en,
            vec,
          });
        }
      }
    }
    this.db = db;
    this.mtimeMs = stat.mtimeMs;
    this.meta = meta;
    this.vectors = vectors;
    return true;
  }

  async search(rawQuery, { limit = 15, kinds = null, queryVector = null } = {}) {
    const startedAt = Date.now();
    const cleanQuery = assertNoPhiQuery(rawQuery);
    if (!cleanQuery || !this.ensureLoaded()) {
      return { ok: false, mode: 'unavailable', elapsedMs: Date.now() - startedAt, hits: [] };
    }

    const safeLimit = Math.max(1, Math.min(Number(limit) || 15, 50));
    const kindSet = Array.isArray(kinds) && kinds.length > 0 ? new Set(kinds) : null;
    const ftsQuery = buildSafeFtsMatchQuery(cleanQuery);

    // 1. FTS5 BM25 ranking (prepend 0.0, 0.0 for UNINDEXED doc_id & kind columns; filter kinds in SQL before LIMIT)
    const bm25Ranks = new Map();
    const docMeta = new Map();
    if (ftsQuery) {
      const kindList = kindSet ? [...kindSet] : [];
      const kindWhere = kindList.length > 0
        ? ` AND d.kind IN (${kindList.map(() => '?').join(', ')})`
        : '';
      const rows = this.db.prepare(`
        SELECT d.doc_id, d.kind, d.entity_id, d.title_fr, d.title_en,
               bm25(docs_fts, 0.0, 0.0, 4.0, 4.0, 1.0, 3.0) AS rank_score
        FROM docs_fts
        JOIN docs d ON d.doc_id = docs_fts.doc_id
        WHERE docs_fts MATCH ?${kindWhere}
        ORDER BY rank_score ASC
        LIMIT ?
      `).all(ftsQuery, ...kindList, safeLimit * 4);

      let rank = 1;
      for (const r of rows) {
        bm25Ranks.set(r.doc_id, { rank, bm25: Number(r.rank_score) });
        docMeta.set(r.doc_id, {
          docId: r.doc_id,
          kind: r.kind,
          entityId: r.entity_id,
          titleFr: r.title_fr,
          titleEn: r.title_en,
        });
        rank += 1;
      }
    }

    // 2. Dense vector cosine ranking (if vectors exist & embedder/queryVector supplied)
    const vecRanks = new Map();
    let activeVec = queryVector || null;
    if (!activeVec && this.vectors.length > 0 && this.embedQuery) {
      try {
        activeVec = await this.embedQuery(cleanQuery);
      } catch {
        activeVec = null;
      }
    }
    let usedVectors = false;
    if (activeVec && this.vectors.length > 0) {
      const qNorm = decodeFloat32Vector(encodeFloat32Vector(activeVec));
      if (qNorm) {
        usedVectors = true;
        const scored = [];
        for (const item of this.vectors) {
          if (kindSet && !kindSet.has(item.kind)) continue;
          const sim = dotProduct(qNorm, item.vec);
          if (sim >= 0.32) scored.push({ item, sim });
        }
        scored.sort((a, b) => b.sim - a.sim);
        scored.slice(0, safeLimit * 4).forEach((entry, idx) => {
          vecRanks.set(entry.item.docId, { rank: idx + 1, cosine: entry.sim });
          if (!docMeta.has(entry.item.docId)) {
            docMeta.set(entry.item.docId, {
              docId: entry.item.docId,
              kind: entry.item.kind,
              entityId: entry.item.entityId,
              titleFr: entry.item.titleFr,
              titleEn: entry.item.titleEn,
            });
          }
        });
      }
    }

    // 3. Reciprocal Rank Fusion (RRF, k = 60)
    const RRF_K = 60;
    const allIds = new Set([...bm25Ranks.keys(), ...vecRanks.keys()]);
    const fused = [];
    for (const docId of allIds) {
      const b = bm25Ranks.get(docId);
      const v = vecRanks.get(docId);
      const score = (b ? 1 / (RRF_K + b.rank) : 0) + (v ? 1.15 / (RRF_K + v.rank) : 0);
      const info = docMeta.get(docId);
      if (!info) continue;
      fused.push({
        ...info,
        score: Math.round(score * 100000) / 100000,
        bm25Rank: b?.rank ?? null,
        vectorRank: v?.rank ?? null,
        cosine: v ? Math.round(v.cosine * 10000) / 10000 : null,
      });
    }
    fused.sort((a, b) => b.score - a.score || a.docId.localeCompare(b.docId));

    return {
      ok: true,
      mode: usedVectors ? 'fts5+vector-rrf' : 'fts5-bm25',
      embeddingModel: usedVectors ? (this.meta.embeddingModel || null) : null,
      docCount: Number(this.meta.docCount || 0),
      vectorCount: this.vectors.length,
      elapsedMs: Date.now() - startedAt,
      hits: fused.slice(0, safeLimit),
    };
  }
}
