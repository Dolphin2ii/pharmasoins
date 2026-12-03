#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { publishSwmAsset, ontoEntity } from './swm-publish.mjs';
import { dkgRequest } from './dkg.mjs';
import { robotsPermits } from './robots.mjs';
import { INTAKE_PHI } from './curate.mjs';
import { DPD_LICENCE_MANIFEST } from './health-canada-dpd.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_STATE = path.join(ROOT, 'data/collector/recalls-state.json');
export const RECALLS_OPENDATA_URL = 'https://recalls-rappels.canada.ca/sites/default/files/opendata-donneesouvertes/SCRSAMDonneesOuvertes.json';
const UA = 'PharmaSoinsBot/1.0 (+https://pharmasoins.ca)';
const MAX_JSON_BYTES = 32 * 1024 * 1024;
const REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

const sha256 = (val) => createHash('sha256').update(val).digest('hex');

export function decodeHtmlEntities(text) {
  return String(text || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
    })
    .replace(/&#(\d+);/gi, (_, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
    });
}

export function cleanTextField(text, max = 1000) {
  return decodeHtmlEntities(String(text || '').replace(/<[^>]+>/g, ' '))
    .replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function isPharmacyHealthRecall(row) {
  if (!row || typeof row !== 'object') return false;
  if (row['Archivé'] === '1' || row['Archivé'] === 1) return false;
  const org = String(row.Organization || '').trim();
  const cat = String(row['Catégorie'] || '').trim();
  if (/vétérinaire/i.test(cat)) return false;
  return (
    org === 'Médicaments et produits de santé'
    || org === 'Produits de santé commercialisés'
    || /^(?:Médicaments|Produits de santé naturels|Vaccins et produits biologiques|Radiopharmaceutiques)/i.test(cat)
  );
}

export function filterAndSortHealthRecalls(rows, { limit = 25 } = {}) {
  if (!Array.isArray(rows)) return [];
  const filtered = [];
  const seenUrl = new Set();
  for (const row of rows) {
    if (!isPharmacyHealthRecall(row)) continue;
    const rawUrl = typeof row.URL === 'string' ? row.URL.trim() : '';
    const title = cleanTextField(row.Titre, 400);
    const date = typeof row['Dernière mise à jour'] === 'string' ? row['Dernière mise à jour'].trim() : '';
    if (!rawUrl || !title || !/^20\d{2}-\d{2}-\d{2}$/.test(date)) continue;
    let parsed;
    try { parsed = new URL(rawUrl); } catch { continue; }
    if (parsed.protocol !== 'https:' || !parsed.hostname.endsWith('canada.ca')) continue;
    if (seenUrl.has(parsed.href)) continue;
    seenUrl.add(parsed.href);

    const parts = [
      row['Classe de rappel'] ? `Classe: ${cleanTextField(row['Classe de rappel'], 40)}` : '',
      row['Catégorie'] ? `Catégorie: ${cleanTextField(row['Catégorie'], 120)}` : '',
      row.Produit ? `Produit: ${cleanTextField(row.Produit, 300)}` : '',
      row['Problème'] ? `Problème: ${cleanTextField(row['Problème'], 250)}` : '',
      row['Ce que vous devriez faire'] ? `Action: ${cleanTextField(row['Ce que vous devriez faire'], 400)}` : '',
    ].filter(Boolean);
    const summary = parts.join(' | ').slice(0, 1000);

    filtered.push({
      nid: String(row.NID || ''),
      url: parsed.href,
      title,
      publishedAt: date,
      category: cleanTextField(row['Catégorie'], 120) || 'Produits de santé',
      recallClass: cleanTextField(row['Classe de rappel'], 40),
      summary: summary || title,
    });
  }
  filtered.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.url.localeCompare(b.url));
  return filtered.slice(0, limit);
}

async function readJsonOptional(file, fallback) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return fallback;
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
}

async function writeAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    await fs.rename(tmp, file);
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => {});
  }
}

async function readStreamBounded(body, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      await body.cancel?.().catch(() => {});
      throw new Error(`Open data response exceeded ${maxBytes} bytes`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export async function scrapeHealthCanadaRecalls({
  statePath = DEFAULT_STATE,
  feedUrl = RECALLS_OPENDATA_URL,
  limit = 25,
  dryRun = false,
  force = false,
  fetchImpl = fetch,
  robotsImpl = robotsPermits,
  dkgReq = dkgRequest,
  now = Date.now(),
} = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('limit must be an integer 1..100');
  }

  const state = await readJsonOptional(statePath, { version: 1, lastRunAt: null, etag: null, lastModified: null, items: {} });
  if (!state.items || typeof state.items !== 'object') state.items = {};

  if (!(await robotsImpl(feedUrl, { fetchImpl }))) {
    throw new Error('Robots policy refused open data recalls URL');
  }

  const headers = { 'User-Agent': UA, Accept: 'application/json' };
  if (!force && state.etag) headers['If-None-Match'] = state.etag;
  if (!force && state.lastModified) headers['If-Modified-Since'] = state.lastModified;

  const res = await fetchImpl(feedUrl, {
    redirect: 'error',
    signal: AbortSignal.timeout(45000),
    headers,
  });

  if (res.status === 304) {
    await res.body?.cancel?.().catch(() => {});
    const out = {
      startedAt: new Date(now).toISOString(),
      finishedAt: new Date().toISOString(),
      dryRun,
      feedStatus: 304,
      notModified: true,
      discovered: 0,
      ingested: 0,
      skippedRecent: Object.keys(state.items).length,
      failed: 0,
      errors: [],
      sample: [],
      totalShared: Object.values(state.items).filter((x) => x?.shared === true).length,
      ok: true,
    };
    state.lastRunAt = out.finishedAt;
    if (!dryRun) await writeAtomic(statePath, state);
    return out;
  }

  if (!res.ok || !res.body) {
    await res.body?.cancel?.().catch(() => {});
    throw new Error(`Recalls Open Data HTTP ${res.status}`);
  }
  const declared = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > MAX_JSON_BYTES) {
    await res.body?.cancel?.().catch(() => {});
    throw new Error(`Recalls Open Data exceeded ${MAX_JSON_BYTES} bytes`);
  }

  const rawBuf = await readStreamBounded(res.body, MAX_JSON_BYTES);
  const rows = JSON.parse(rawBuf.toString('utf8'));
  const selected = filterAndSortHealthRecalls(rows, { limit });

  const summary = {
    startedAt: new Date(now).toISOString(),
    dryRun,
    feedStatus: res.status,
    notModified: false,
    discovered: selected.length,
    ingested: 0,
    skippedRecent: 0,
    failed: 0,
    errors: [],
    sample: [],
  };

  for (const item of selected) {
    const hash16 = sha256(item.url).slice(0, 16);
    const prev = state.items[hash16];
    const contentHash = sha256(JSON.stringify([item.url, item.title, item.publishedAt, item.summary])).slice(0, 12);

    if (!force && prev?.contentHash === contentHash && prev?.shared === true && prev?.lastIngestedAt && (now - Date.parse(prev.lastIngestedAt)) < REFRESH_MS) {
      summary.skippedRecent++;
      continue;
    }

    if (INTAKE_PHI.test(item.title) || INTAKE_PHI.test(item.summary)) {
      summary.failed++;
      summary.errors.push({ hash16, category: 'recall-content-refused' });
      continue;
    }

    try {
      const observedAt = new Date(now).toISOString();
      const entity = ontoEntity({
        id: `https://aipharmagent.org/healthcanada/recall-${hash16}`,
        type: 'SafetyAlert',
        title: item.title,
        url: item.url,
        sourceUrl: item.url,
        source: 'healthcanada',
        sourceSite: 'recalls-rappels.canada.ca',
        documentType: item.recallClass ? `Rappel de produits de santé (${item.recallClass})` : 'Rappel de produits de santé',
        theme: ['Santé Canada', 'Rappels et avis de sécurité', item.category],
        summaryParagraph: item.summary,
        publishedAt: item.publishedAt,
        observedAt,
        language: 'fr',
        license: 'OGL-Canada-2.0',
        noEndorsementNotice: DPD_LICENCE_MANIFEST.noEndorsementNotice,
        reviewStatus: 'scraper-extracted',
        publicationStatus: 'scraper-extracted; not human verified',
        needsHumanReview: true,
        humanVerification: 'not-human-verified',
      });

      if (!dryRun) {
        const assetName = `hc-recall-${hash16}-${contentHash}`;
        await publishSwmAsset({
          assetName,
          entities: [entity],
          request: dkgReq,
        });
        state.items[hash16] = {
          id: entity['@id'],
          url: item.url,
          publishedAt: item.publishedAt,
          contentHash,
          assetName,
          shared: true,
          lastIngestedAt: observedAt,
        };
      }
      summary.ingested++;
      if (summary.sample.length < 5) {
        summary.sample.push({ title: item.title, publishedAt: item.publishedAt, url: item.url });
      }
    } catch {
      summary.failed++;
      summary.errors.push({ hash16, category: 'recall-publish-failed' });
    }
  }

  state.lastRunAt = new Date().toISOString();
  state.etag = res.headers?.get?.('etag') || state.etag || null;
  state.lastModified = res.headers?.get?.('last-modified') || state.lastModified || null;
  if (!dryRun) {
    await writeAtomic(statePath, state);
  }
  summary.totalShared = Object.values(state.items).filter((x) => x?.shared === true).length;
  summary.finishedAt = new Date().toISOString();
  summary.ok = summary.discovered > 0 && summary.failed < summary.discovered;
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let limit = 25;
  let dryRun = false;
  let force = false;
  for (const arg of process.argv.slice(2)) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--force') force = true;
    else if (arg.startsWith('--limit=')) limit = Number(arg.slice(8));
    else throw new Error('Usage: scrape-health-canada-recalls.mjs [--limit=N] [--dry-run] [--force]');
  }
  scrapeHealthCanadaRecalls({ limit, dryRun, force }).then((res) => {
    console.log(JSON.stringify(res, null, 2));
    if (!res.ok) process.exitCode = 1;
  }).catch((err) => {
    console.error(err?.message || 'Health Canada recalls scrape failed');
    process.exitCode = 1;
  });
}
