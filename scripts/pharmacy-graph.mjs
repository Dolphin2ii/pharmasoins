// Local SQLite zero-PII Knowledge Graph + FTS5 index for one pharmacy's de-identified consultation
// memory (`PS-XXXX-XXXX` cases and pseudonymous `PAT-XXXXXXXX` longitudinal links).
//
// Runs strictly locally using Node's built-in `node:sqlite` (`DatabaseSync`) with WAL mode:
// - Stores ZERO nominative fields (enforces structural key rejection + RAMQ/phone/email regex fail-closed).
// - Projects deterministic RDF triples into `inputs` (in-progress) and `findings` (confirmed PL-67 / completed)
//   plus FTS5 full-text indexing for sub-millisecond retrieval from local AI harnesses via MCP.
// - Supports atomic Law 25 deletion (`deleteCase` / `deletePatientLink`) and exports DKG v10 JSON-LD
//   with `publishStatus: 'local_only'` and `pharm:dkgUal: null`.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PHARMAGENT_CONTEXT, projectDashboardCaseJsonLd } from '../clinical/shared/clinical-metrics.mjs';

const PII_KEYS = new Set([
  'firstname', 'lastname', 'fullname', 'ramq', 'dateofbirth', 'birthdate', 'dob',
  'phone', 'phonenumber', 'telephone', 'email', 'emailaddress', 'address', 'postalcode', 'zipcode',
]);
const PII_TEXT_PATTERNS = [
  /\b[A-Za-z]{4}\s*\d{4}\s*\d{4}\b/,
  /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
];
const CASE_CODE_RE = /^PS-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const PATIENT_LINK_RE = /^PAT-[A-Z0-9]{4,64}$/;

const normalizeKey = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
const isEmpty = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

function scanPiiKeys(node, at, hits) {
  if (Array.isArray(node)) {
    node.forEach((item, i) => scanPiiKeys(item, `${at}[${i}]`, hits));
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) {
    const here = `${at}.${k}`;
    if (PII_KEYS.has(normalizeKey(k))) {
      if (!isEmpty(v)) hits.push(here);
      continue;
    }
    scanPiiKeys(v, here, hits);
  }
}

function scanPiiText(node, at, hits) {
  if (typeof node === 'string') {
    for (const pattern of PII_TEXT_PATTERNS) {
      if (pattern.test(node)) {
        hits.push(at);
        break;
      }
    }
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((item, i) => scanPiiText(item, `${at}[${i}]`, hits));
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) scanPiiText(v, `${at}.${k}`, hits);
}

function assertZeroPii(payload) {
  const keyHits = [];
  scanPiiKeys(payload, '$', keyHits);
  if (keyHits.length) {
    const err = new Error(`pii-fields-present: ${keyHits.join(', ')}`);
    err.code = 'pii-fields-present';
    err.fields = keyHits;
    throw err;
  }
  const textHits = [];
  scanPiiText(payload, '$', textHits);
  if (textHits.length) {
    const err = new Error(`pii-detected-in-payload: ${textHits.join(', ')}`);
    err.code = 'pii-detected-in-payload';
    err.fields = textHits;
    throw err;
  }
}

function safeJsonParse(raw, fallback = null) {
  try { return JSON.parse(raw); } catch { return fallback; }
}

function ftsQueryString(raw) {
  const tokens = String(raw ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .match(/[a-z0-9_-]{2,}/g);
  if (!tokens?.length) return null;
  return [...new Set(tokens)].slice(0, 8).map((tok) => `"${tok.replace(/"/g, '')}"`).join(' OR ');
}

function buildSearchCorpus({ caseCode, patientLinkId, status, urgency, approach, brief, pl67Activity }) {
  const answers = brief?.answers && typeof brief.answers === 'object' ? Object.values(brief.answers) : [];
  const labs = Array.isArray(brief?.labs) ? brief.labs.map((l) => `${l.analyte ?? ''} ${l.value ?? ''}`) : [];
  const vitals = Array.isArray(brief?.vitals) ? brief.vitals.map((v) => v.kind ?? '') : [];
  const parts = [
    caseCode, patientLinkId, status, urgency, approach, brief?.intent, pl67Activity,
    brief?.intervention?.actType, brief?.intervention?.summary,
    brief?.text,
    ...answers, ...labs, ...vitals,
  ].filter((v) => typeof v === 'string' && v.trim() !== '');
  return parts.join(' ').normalize('NFKC').slice(0, 16_000);
}

function extractTriples({
  subject, graphId, caseCode, patientLinkId, status, urgency, approach,
  intent, pl67Activity, pl67Confirmed, bmiCategory, frsCategory, brief, workflowSteps, nowIso,
}) {
  const rows = [];
  const seen = new Set();
  const push = (predicate, object) => {
    if (object === null || object === undefined || object === '') return;
    const obj = String(object);
    const key = `${predicate}\0${obj}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ subject, predicate, object: obj, graphId, caseCode, createdAt: nowIso });
  };
  push('rdf:type', 'pharm:ClinicalCase');
  if (patientLinkId) push('pharm:belongsToPatient', patientLinkId);
  if (status) push('pharm:hasStatus', status);
  if (urgency) push('pharm:hasUrgency', urgency);
  if (approach) push('pharm:hasApproach', approach);
  if (intent) push('pharm:hasIntent', intent);
  if (pl67Activity) push('pharm:hasPl67Activity', pl67Activity);
  push('pharm:pl67Confirmed', pl67Confirmed ? 'true' : 'false');
  if (bmiCategory) push('pharm:hasMetricCategory', `bmi:${bmiCategory}`);
  if (frsCategory) push('pharm:hasMetricCategory', `frs:${frsCategory}`);
  if (brief?.intervention?.actType) push('pharm:hasInterventionAct', brief.intervention.actType);
  for (const vital of Array.isArray(brief?.vitals) ? brief.vitals : []) {
    if (vital?.kind) push('pharm:hasVitalKind', vital.kind);
  }
  for (const lab of Array.isArray(brief?.labs) ? brief.labs : []) {
    if (lab?.analyte) push('pharm:hasLabAnalyte', lab.analyte);
  }
  if (workflowSteps && typeof workflowSteps === 'object' && !Array.isArray(workflowSteps)) {
    for (const [stage, done] of Object.entries(workflowSteps)) {
      if (done === true || done === 'done' || done === 'completed') push('pharm:completedStage', stage);
    }
  } else if (Array.isArray(workflowSteps)) {
    for (const stage of workflowSteps) push('pharm:completedStage', stage);
  }
  return rows;
}

/**
 * Open or initialize the pharmacy-local zero-PII SQLite Knowledge Graph.
 */
export function createPharmacyCaseGraph({ dbPath = ':memory:' } = {}) {
  const resolvedPath = dbPath === ':memory:' ? ':memory:' : path.resolve(dbPath);
  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }
  const db = new DatabaseSync(resolvedPath);
  try { db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;'); } catch { /* in-memory skips WAL */ }

  db.exec(`
    CREATE TABLE IF NOT EXISTS kg_cases (
      case_code TEXT PRIMARY KEY,
      patient_link_id TEXT,
      status TEXT,
      urgency TEXT,
      approach TEXT,
      intent TEXT,
      pl67_activity TEXT,
      pl67_confirmed INTEGER NOT NULL DEFAULT 0,
      bmi_category TEXT,
      frs_category TEXT,
      updated_at TEXT NOT NULL,
      brief_json TEXT NOT NULL,
      jsonld_json TEXT NOT NULL,
      search_text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_kg_cases_patient ON kg_cases (patient_link_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_kg_cases_status ON kg_cases (status, pl67_confirmed, urgency);
    CREATE TABLE IF NOT EXISTS kg_triples (
      subject TEXT NOT NULL,
      predicate TEXT NOT NULL,
      object TEXT NOT NULL,
      graph_id TEXT NOT NULL,
      case_code TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_kg_triples_sp ON kg_triples (subject, predicate);
    CREATE INDEX IF NOT EXISTS idx_kg_triples_po ON kg_triples (predicate, object);
    CREATE INDEX IF NOT EXISTS idx_kg_triples_case ON kg_triples (case_code);
  `);

  let hasFts5 = false;
  try {
    db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS kg_fts USING fts5(case_code UNINDEXED, patient_link_id UNINDEXED, search_text);');
    hasFts5 = true;
  } catch {
    hasFts5 = false;
  }

  function upsertCase(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('case-payload-invalid');
    }
    assertZeroPii(payload);
    const brief = payload.aiBrief && typeof payload.aiBrief === 'object' ? payload.aiBrief : {};
    const caseCode = String(payload.caseCode ?? brief.caseCode ?? '').trim();
    if (!CASE_CODE_RE.test(caseCode)) {
      throw new Error('caseCode must match PS-XXXX-XXXX');
    }
    const rawLink = payload.patientLinkId ?? brief.patientLinkId ?? null;
    const patientLinkId = typeof rawLink === 'string' && PATIENT_LINK_RE.test(rawLink) ? rawLink : null;
    const status = typeof payload.status === 'string' ? payload.status : 'received';
    const urgency = typeof payload.urgency === 'string' ? payload.urgency : 'non-urgent';
    const approach = typeof payload.approach === 'string' ? payload.approach : 'web';
    const intent = typeof (payload.intent ?? brief.intent) === 'string' ? (payload.intent ?? brief.intent) : null;
    const pl67Activity = typeof brief?.pl67?.activityCategory === 'string' ? brief.pl67.activityCategory : null;
    const pl67Confirmed = brief?.pl67?.confirmed === true ? 1 : 0;
    const metrics = payload.metrics ?? brief.metrics ?? {};
    const bmiCategory = typeof metrics?.bmi?.category === 'string' ? metrics.bmi.category : null;
    const frsCategory = typeof metrics?.frs?.category === 'string' ? metrics.frs.category : null;
    const nowIso = typeof payload.updatedAt === 'string' && payload.updatedAt
      ? payload.updatedAt
      : new Date().toISOString();

    const jsonLd = payload.dkgJsonLd && Array.isArray(payload.dkgJsonLd['@graph']) && payload.dkgJsonLd['@graph'].length
      ? payload.dkgJsonLd
      : projectDashboardCaseJsonLd({
          caseCode,
          patientLinkId,
          status,
          approach,
          urgency,
          workflowSteps: payload.workflowSteps ?? {},
          metrics,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
    const entity = jsonLd['@graph']?.[0] ?? {};
    const subject = typeof entity['@id'] === 'string' && entity['@id']
      ? entity['@id']
      : `https://aipharmagent.com/ka/consultation/local/${caseCode}`;
    const graphId = pl67Confirmed || status === 'done' ? 'findings' : 'inputs';
    const corpus = buildSearchCorpus({
      caseCode, patientLinkId, status, urgency, approach, brief, pl67Activity,
    });
    const triples = extractTriples({
      subject, graphId, caseCode, patientLinkId, status, urgency, approach, intent,
      pl67Activity, pl67Confirmed: Boolean(pl67Confirmed), bmiCategory, frsCategory,
      brief, workflowSteps: payload.workflowSteps ?? {}, nowIso,
    });

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`
        INSERT INTO kg_cases (
          case_code, patient_link_id, status, urgency, approach, intent,
          pl67_activity, pl67_confirmed, bmi_category, frs_category, updated_at,
          brief_json, jsonld_json, search_text
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(case_code) DO UPDATE SET
          patient_link_id = excluded.patient_link_id,
          status = excluded.status,
          urgency = excluded.urgency,
          approach = excluded.approach,
          intent = excluded.intent,
          pl67_activity = excluded.pl67_activity,
          pl67_confirmed = excluded.pl67_confirmed,
          bmi_category = excluded.bmi_category,
          frs_category = excluded.frs_category,
          updated_at = excluded.updated_at,
          brief_json = excluded.brief_json,
          jsonld_json = excluded.jsonld_json,
          search_text = excluded.search_text
      `).run(
        caseCode, patientLinkId, status, urgency, approach, intent,
        pl67Activity, pl67Confirmed, bmiCategory, frsCategory, nowIso,
        JSON.stringify(brief), JSON.stringify(jsonLd), corpus,
      );

      db.prepare('DELETE FROM kg_triples WHERE case_code = ?').run(caseCode);
      const insertTriple = db.prepare(`
        INSERT INTO kg_triples (subject, predicate, object, graph_id, case_code, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const row of triples) {
        insertTriple.run(row.subject, row.predicate, row.object, row.graphId, row.caseCode, row.createdAt);
      }

      if (hasFts5) {
        db.prepare('DELETE FROM kg_fts WHERE case_code = ?').run(caseCode);
        db.prepare('INSERT INTO kg_fts (case_code, patient_link_id, search_text) VALUES (?, ?, ?)')
          .run(caseCode, patientLinkId ?? '', corpus);
      }
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore rollback error */ }
      throw err;
    }
    return { ok: true, caseCode, patientLinkId, graphId, tripleCount: triples.length };
  }

  function queryPatientGraph(patientLinkId) {
    const id = String(patientLinkId ?? '').trim();
    if (!PATIENT_LINK_RE.test(id)) throw new Error('patientLinkId must match PAT-XXXXXXXX');
    const caseRows = db.prepare(`
      SELECT case_code, patient_link_id, status, urgency, approach, intent, pl67_activity,
        pl67_confirmed, bmi_category, frs_category, updated_at, brief_json
      FROM kg_cases WHERE patient_link_id = ? ORDER BY updated_at DESC, case_code DESC
    `).all(id);
    const visits = [];
    const analytes = new Set();
    const intents = new Set();
    let confirmedPl67 = 0;
    for (const row of caseRows) {
      const brief = safeJsonParse(row.brief_json, {});
      for (const lab of Array.isArray(brief?.labs) ? brief.labs : []) {
        if (lab?.analyte) analytes.add(lab.analyte);
      }
      if (row.intent) intents.add(row.intent);
      if (row.pl67_confirmed) confirmedPl67 += 1;
      visits.push({
        caseCode: row.case_code,
        status: row.status,
        urgency: row.urgency,
        approach: row.approach,
        intent: row.intent,
        pl67Activity: row.pl67_activity,
        pl67Confirmed: Boolean(row.pl67_confirmed),
        bmiCategory: row.bmi_category,
        frsCategory: row.frs_category,
        updatedAt: row.updated_at,
        aiBrief: brief,
      });
    }
    const tripleRows = caseRows.length ? db.prepare(`
      SELECT subject, predicate, object, graph_id AS graphId, case_code AS caseCode
      FROM kg_triples WHERE case_code IN (SELECT case_code FROM kg_cases WHERE patient_link_id = ?)
      ORDER BY case_code, predicate, object
    `).all(id) : [];
    return {
      ok: true,
      patientLinkId: id,
      visitCount: visits.length,
      distinctAnalytes: [...analytes].sort(),
      distinctIntents: [...intents].sort(),
      pl67Summary: { confirmed: confirmedPl67, unconfirmed: visits.length - confirmedPl67 },
      visits,
      triples: tripleRows,
      privacy: 'Opaque PAT-XXXXXXXX / PS-XXXX-XXXX codes only; zero PII stored.',
    };
  }

  function searchCases({
    query = '', analyte = '', pl67Activity = '', pl67Unconfirmed = false,
    urgency = '', metricCategory = '', stage = '', limit = 25,
  } = {}) {
    const cap = Math.max(1, Math.min(100, Number(limit) || 25));
    const where = ['1 = 1'];
    const params = [];
    const trimmedQuery = String(query ?? '').trim();
    const ftsExpr = trimmedQuery ? ftsQueryString(trimmedQuery) : null;
    let queryMode = 'structured';

    if (trimmedQuery) {
      if (hasFts5 && ftsExpr) {
        where.push('c.case_code IN (SELECT case_code FROM kg_fts WHERE kg_fts MATCH ?)');
        params.push(ftsExpr);
        queryMode = 'fts5';
      } else {
        where.push('LOWER(c.search_text) LIKE ?');
        params.push(`%${trimmedQuery.toLowerCase()}%`);
        queryMode = 'like';
      }
    }
    if (urgency) {
      where.push('c.urgency = ?');
      params.push(String(urgency));
    }
    if (pl67Activity) {
      where.push('c.pl67_activity = ?');
      params.push(String(pl67Activity));
    }
    if (pl67Unconfirmed === true) {
      where.push('c.pl67_confirmed = 0');
    }
    const tripleFilter = (predicate, object) => {
      where.push('EXISTS (SELECT 1 FROM kg_triples t WHERE t.case_code = c.case_code AND t.predicate = ? AND t.object = ?)');
      params.push(predicate, String(object));
    };
    if (analyte) tripleFilter('pharm:hasLabAnalyte', analyte);
    if (metricCategory) tripleFilter('pharm:hasMetricCategory', metricCategory);
    if (stage) tripleFilter('pharm:completedStage', stage);

    const rows = db.prepare(`
      SELECT c.case_code, c.patient_link_id, c.status, c.urgency, c.approach, c.intent,
        c.pl67_activity, c.pl67_confirmed, c.bmi_category, c.frs_category, c.updated_at, c.brief_json
      FROM kg_cases c
      WHERE ${where.join(' AND ')}
      ORDER BY c.updated_at DESC, c.case_code DESC
      LIMIT ?
    `).all(...params, cap);

    return {
      ok: true,
      queryMode,
      ftsEnabled: hasFts5,
      count: rows.length,
      matches: rows.map((row) => ({
        caseCode: row.case_code,
        patientLinkId: row.patient_link_id,
        status: row.status,
        urgency: row.urgency,
        approach: row.approach,
        intent: row.intent,
        pl67Activity: row.pl67_activity,
        pl67Confirmed: Boolean(row.pl67_confirmed),
        bmiCategory: row.bmi_category,
        frsCategory: row.frs_category,
        updatedAt: row.updated_at,
        aiBrief: safeJsonParse(row.brief_json, {}),
      })),
    };
  }

  function exportJsonLd({ patientLinkId = null, caseCode = null } = {}) {
    const clauses = [];
    const params = [];
    if (caseCode) {
      if (!CASE_CODE_RE.test(String(caseCode))) throw new Error('caseCode must match PS-XXXX-XXXX');
      clauses.push('case_code = ?');
      params.push(String(caseCode));
    }
    if (patientLinkId) {
      if (!PATIENT_LINK_RE.test(String(patientLinkId))) throw new Error('patientLinkId must match PAT-XXXXXXXX');
      clauses.push('patient_link_id = ?');
      params.push(String(patientLinkId));
    }
    const sql = `SELECT jsonld_json FROM kg_cases${clauses.length ? ` WHERE ${clauses.join(' AND ')}` : ''} ORDER BY updated_at DESC LIMIT 200`;
    const rows = db.prepare(sql).all(...params);
    const graph = [];
    for (const row of rows) {
      const doc = safeJsonParse(row.jsonld_json, null);
      if (Array.isArray(doc?.['@graph'])) graph.push(...doc['@graph']);
    }
    return {
      '@context': PHARMAGENT_CONTEXT,
      publishStatus: 'local_only',
      zeroPii: true,
      count: graph.length,
      '@graph': graph,
    };
  }

  function deleteCase(caseCode) {
    const code = String(caseCode ?? '').trim();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM kg_triples WHERE case_code = ?').run(code);
      if (hasFts5) db.prepare('DELETE FROM kg_fts WHERE case_code = ?').run(code);
      const res = db.prepare('DELETE FROM kg_cases WHERE case_code = ?').run(code);
      db.exec('COMMIT');
      return { ok: true, deletedCases: res.changes ?? 0 };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  function deletePatientLink(patientLinkId) {
    const id = String(patientLinkId ?? '').trim();
    db.exec('BEGIN IMMEDIATE');
    try {
      const codes = db.prepare('SELECT case_code FROM kg_cases WHERE patient_link_id = ?').all(id).map((r) => r.case_code);
      db.prepare('DELETE FROM kg_triples WHERE case_code IN (SELECT case_code FROM kg_cases WHERE patient_link_id = ?)').run(id);
      if (hasFts5) db.prepare('DELETE FROM kg_fts WHERE patient_link_id = ?').run(id);
      const res = db.prepare('DELETE FROM kg_cases WHERE patient_link_id = ?').run(id);
      db.exec('COMMIT');
      return { ok: true, deletedCases: res.changes ?? 0, deletedCaseCodes: codes };
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  function stats() {
    const casesRow = db.prepare('SELECT count(*) AS n FROM kg_cases').get();
    const patientsRow = db.prepare('SELECT count(DISTINCT patient_link_id) AS n FROM kg_cases WHERE patient_link_id IS NOT NULL').get();
    const triplesRow = db.prepare('SELECT count(*) AS n FROM kg_triples').get();
    const graphs = db.prepare('SELECT graph_id AS graphId, count(*) AS n FROM kg_triples GROUP BY graph_id').all();
    return {
      dbPath: resolvedPath,
      ftsEnabled: hasFts5,
      caseCount: Number(casesRow?.n ?? 0),
      patientLinkCount: Number(patientsRow?.n ?? 0),
      tripleCount: Number(triplesRow?.n ?? 0),
      graphs: Object.fromEntries(graphs.map((g) => [g.graphId, Number(g.n)])),
    };
  }

  function close() {
    db.close();
  }

  return {
    upsertCase,
    queryPatientGraph,
    searchCases,
    exportJsonLd,
    deleteCase,
    deletePatientLink,
    stats,
    close,
  };
}
