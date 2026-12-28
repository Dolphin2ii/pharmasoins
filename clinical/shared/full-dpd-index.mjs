// Local SQLite FTS5 reader/writer for the full Health Canada Marketed Human DPD
// open-data index (Open Government Licence - Canada v2.0). Zero PHI permitted.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { INTAKE_PHI } from '../../scripts/curate.mjs';

export const FULL_DPD_SCHEMA_VERSION = 'pharmasoins-full-dpd-v1';
export const DPD_OGL_LICENCE = 'Open Government Licence – Canada v2.0';
export const DPD_OGL_URL = 'https://open.canada.ca/en/open-government-licence-canada';

function normalizeDpdSearch(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/\u0153/giu, 'oe')
    .replace(/\u00e6/giu, 'ae')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function writeFullDpdSqliteIndex(dbPath, products, { sourceTimestamp = new Date().toISOString() } = {}) {
  const resolved = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmpPath = `${resolved}.tmp.${process.pid}.${Date.now()}`;
  const db = new DatabaseSync(tmpPath);
  try {
    db.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE products (
        drug_code INTEGER PRIMARY KEY,
        din TEXT NOT NULL,
        brand_name TEXT NOT NULL,
        active_ingredients TEXT NOT NULL,
        dosage_form TEXT NOT NULL,
        route TEXT NOT NULL,
        company_name TEXT NOT NULL,
        schedule TEXT NOT NULL,
        atc_number TEXT NOT NULL,
        atc_name TEXT NOT NULL,
        product_status TEXT NOT NULL,
        source_url TEXT NOT NULL
      );
      CREATE INDEX idx_products_din ON products(din);
      CREATE VIRTUAL TABLE products_fts USING fts5(
        drug_code UNINDEXED,
        din,
        brand_name,
        active_ingredients,
        dosage_form,
        route,
        company_name,
        atc_name,
        tokenize='unicode61 remove_diacritics 2'
      );
    `);

    const insProd = db.prepare(`
      INSERT OR REPLACE INTO products
      (drug_code, din, brand_name, active_ingredients, dosage_form, route, company_name, schedule, atc_number, atc_name, product_status, source_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insFts = db.prepare(`
      INSERT INTO products_fts
      (drug_code, din, brand_name, active_ingredients, dosage_form, route, company_name, atc_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insMeta = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');

    db.exec('BEGIN');
    for (const p of products) {
      insProd.run(
        Number(p.drugCode),
        String(p.din || ''),
        String(p.brandName || ''),
        String(p.activeIngredientsText || ''),
        String(p.dosageForm || ''),
        String(p.route || ''),
        String(p.companyName || ''),
        String(p.schedule || ''),
        String(p.atcNumber || ''),
        String(p.atcName || ''),
        String(p.productStatus || 'MARKETED'),
        String(p.sourceUrl || `https://health-products.canada.ca/dpd-bdpp/info?lang=eng&code=${p.drugCode}`),
      );
      insFts.run(
        Number(p.drugCode),
        String(p.din || ''),
        String(p.brandName || ''),
        String(p.activeIngredientsText || ''),
        String(p.dosageForm || ''),
        String(p.route || ''),
        String(p.companyName || ''),
        String(p.atcName || ''),
      );
    }
    insMeta.run('schemaVersion', FULL_DPD_SCHEMA_VERSION);
    insMeta.run('builtAt', sourceTimestamp);
    insMeta.run('productCount', String(products.length));
    insMeta.run('licence', DPD_OGL_LICENCE);
    insMeta.run('licenceUrl', DPD_OGL_URL);
    db.exec('COMMIT');
    db.exec("INSERT INTO products_fts(products_fts) VALUES('optimize')");
  } finally {
    db.close();
  }

  fs.renameSync(tmpPath, resolved);
  return {
    dbPath: resolved,
    productCount: products.length,
    builtAt: sourceTimestamp,
  };
}

function rowToProductItem(row, curationLabel) {
  return {
    id: `https://pharmasoins.ca/ka/dpd/${row.drug_code}`,
    drugCode: Number(row.drug_code),
    din: row.din,
    brandName: row.brand_name || undefined,
    activeIngredientsText: row.active_ingredients || undefined,
    dosageForm: row.dosage_form || undefined,
    route: row.route || undefined,
    companyName: row.company_name || undefined,
    schedule: row.schedule || undefined,
    atcNumber: row.atc_number || undefined,
    atcName: row.atc_name || undefined,
    productStatus: row.product_status || 'MARKETED',
    sourceUrl: row.source_url,
    matchedInns: [],
    licence: DPD_OGL_LICENCE,
    curationLabel,
    indexSource: 'health-canada-dpd-full-ogl',
  };
}

export class FullDpdIndexReader {
  constructor(dbPath) {
    this.dbPath = path.resolve(dbPath);
    this.db = null;
    this.mtimeMs = 0;
    this.lastStatCheck = 0;
    this.meta = {};
  }

  close() {
    if (this.db) {
      try { this.db.close(); } catch { /* ignore */ }
      this.db = null;
    }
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
    const rows = db.prepare('SELECT key, value FROM meta').all();
    this.meta = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    this.db = db;
    this.mtimeMs = stat.mtimeMs;
    return true;
  }

  search({ din, drugCode, term, limit = 10, curationLabel = 'automatically curated; not human verified' } = {}) {
    if (din !== undefined && INTAKE_PHI.test(String(din))) {
      throw new Error('Patient-identifying information is not accepted in din');
    }
    if (term !== undefined && INTAKE_PHI.test(String(term))) {
      throw new Error('Patient-identifying information is not accepted in term');
    }
    if (!this.ensureLoaded()) return null;

    const safeLimit = Math.max(1, Math.min(Number(limit) || 10, 50));
    let rows = [];

    if (din) {
      rows = this.db.prepare('SELECT * FROM products WHERE din = ? ORDER BY drug_code LIMIT ?').all(String(din), safeLimit);
    } else if (drugCode !== undefined) {
      rows = this.db.prepare('SELECT * FROM products WHERE drug_code = ? LIMIT ?').all(Number(drugCode), safeLimit);
    } else if (term) {
      const tokens = normalizeDpdSearch(term).split(/[\s-]+/).filter((t) => t.length >= 2).slice(0, 10);
      if (tokens.length === 0) return { items: [], totalIndexed: Number(this.meta.productCount || 0) };
      const matchExpr = tokens.map((t) => (t.length >= 3 ? `"${t}"*` : `"${t}"`)).join(' AND ');
      rows = this.db.prepare(`
        SELECT p.*, bm25(products_fts, 0.0, 6.0, 5.0, 4.0, 1.0, 1.0, 1.0, 2.0) AS r
        FROM products_fts
        JOIN products p ON p.drug_code = products_fts.drug_code
        WHERE products_fts MATCH ?
        ORDER BY r ASC, p.drug_code ASC
        LIMIT ?
      `).all(matchExpr, safeLimit);

      if (rows.length === 0 && tokens.length > 1) {
        const orExpr = tokens.map((t) => (t.length >= 3 ? `"${t}"*` : `"${t}"`)).join(' OR ');
        rows = this.db.prepare(`
          SELECT p.*, bm25(products_fts, 0.0, 6.0, 5.0, 4.0, 1.0, 1.0, 1.0, 2.0) AS r
          FROM products_fts
          JOIN products p ON p.drug_code = products_fts.drug_code
          WHERE products_fts MATCH ?
          ORDER BY r ASC, p.drug_code ASC
          LIMIT ?
        `).all(orExpr, safeLimit);
      }
    }

    return {
      totalIndexed: Number(this.meta.productCount || 0),
      builtAt: this.meta.builtAt || null,
      items: rows.map((r) => rowToProductItem(r, curationLabel)),
    };
  }
}
