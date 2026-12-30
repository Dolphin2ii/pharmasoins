#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { publishSwmAsset, ontoEntity } from './swm-publish.mjs';
import { ingestDpdProducts } from './ingest-health-canada-dpd.mjs';
import { scrapeHealthCanadaRecalls, decodeHtmlEntities, cleanTextField } from './scrape-health-canada-recalls.mjs';
import { dkgRequest } from './dkg.mjs';
import { robotsPermits } from './robots.mjs';
import { USER_AGENT as LEGIS_UA } from './official-http.mjs';
import { INTAKE_PHI } from './curate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_STATE = path.join(ROOT, 'data/collector/topic-scrapers-state.json');
const DEFAULT_ITEMS = path.join(ROOT, 'data/collector/topic-items-state.json');
const DEFAULT_LOCK = path.join(ROOT, 'data/collector/.topics.lock');
const BOT_UA = 'PharmasoinsBot/1.0 (+https://pharmasoins.ca)';
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const DEFAULT_DELAY_MS = 1500;

const sha256 = (val) => createHash('sha256').update(String(val)).digest('hex');
const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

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

export function extractSameHostLinks(html, baseUrl, { pathRegex, limit = 25 } = {}) {
  const base = new URL(baseUrl);
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    let resolved;
    try { resolved = new URL(decodeHtmlEntities(m[1].trim()), base); } catch { continue; }
    if (resolved.protocol !== 'https:' || resolved.hostname !== base.hostname) continue;
    resolved.hash = '';
    const href = resolved.href;
    if (seen.has(href)) continue;
    if (pathRegex && !pathRegex.test(resolved.pathname)) continue;
    let title = cleanTextField(m[2], 300);
    const GENERIC_CTA = /^(?:t[ée]l[ée]charger|download|consulter|lire(?:\s+la\s+suite)?|en\s+savoir\s+plus|voir|ouvrir|cliquer\s+ici|pdf|voir\s+le\s+document)$/i;
    if (!title || title.length < 6 || GENERIC_CTA.test(title)) {
      const seg = resolved.pathname.split('/').filter(Boolean).pop() || '';
      title = cleanTextField(decodeURIComponent(seg).replace(/[-_]+/g, ' ').replace(/\.(html|pdf)$/i, ''), 300);
    }
    if (!title || title.length < 4 || INTAKE_PHI.test(title)) continue;
    seen.add(href);
    out.push({ url: href, title });
    if (out.length >= limit) break;
  }
  return out;
}

export function parseLegisMeta(html, url) {
  const text = String(html || '');
  const meta = (name) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const r1 = new RegExp(`<meta[^>]+name=["']${escaped}["'][^>]+content=["']([^"']*)["']`, 'i');
    const r2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+name=["']${escaped}["']`, 'i');
    const raw = (text.match(r1) || text.match(r2))?.[1];
    return cleanTextField(raw || '', 300).replace(/^[-–:\s]+/, '').trim();
  };
  const title = meta('dc.title') || meta('Title') || cleanTextField(text.match(/<title>([^<]+)<\/title>/i)?.[1] || '', 300);
  const created = meta('dc.date.created');
  const publishedAt = /^\d{4}-\d{2}-\d{2}$/.test(created) ? created : null;
  const code = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'ref');
  return {
    code,
    title: title ? `${code} — ${title}` : code,
    publishedAt,
    url,
  };
}

export function parsePubmedSummary(summaryJson, { limit = 15 } = {}) {
  const result = summaryJson?.result;
  if (!result || !Array.isArray(result.uids)) return [];
  const out = [];
  for (const uid of result.uids.slice(0, limit)) {
    const item = result[String(uid)];
    if (!item || typeof item.title !== 'string') continue;
    const title = cleanTextField(item.title, 400);
    if (!title || INTAKE_PHI.test(title)) continue;
    const authors = Array.isArray(item.authors)
      ? item.authors.slice(0, 4).map((a) => cleanTextField(a?.name, 80)).filter(Boolean).join(', ')
      : '';
    const journal = cleanTextField(item.fulljournalname || item.source || '', 160);
    const pubdate = cleanTextField(item.pubdate || item.epubdate || '', 40);
    const summary = [journal, authors, pubdate, `PMID: ${uid}`].filter(Boolean).join(' — ').slice(0, 900);
    out.push({
      pmid: String(uid),
      title,
      url: `https://pubmed.ncbi.nlm.nih.gov/${uid}/`,
      publishedAt: pubdate || null,
      summary,
    });
  }
  return out;
}

async function fetchBounded(url, { fetchImpl, robotsImpl, headers, checkRobots = true, acceptJson = false } = {}) {
  if (checkRobots && !(await robotsImpl(url, { fetchImpl }))) {
    const err = new Error('Robots policy refused URL');
    err.code = 'ROBOTS_REFUSED';
    throw err;
  }
  const res = await fetchImpl(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers,
  });
  if (!res.ok) {
    await res.body?.cancel?.().catch(() => {});
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_HTML_BYTES) {
    throw new Error('Response exceeded bounded size');
  }
  return acceptJson ? JSON.parse(text) : text;
}

function makeHostPacer(delayMs) {
  const lastByHost = new Map();
  return async (url) => {
    const host = new URL(url).hostname;
    const prev = lastByHost.get(host) || 0;
    const wait = delayMs - (Date.now() - prev);
    if (wait > 0) await sleep(wait);
    lastByHost.set(host, Date.now());
  };
}

async function publishCatalogItems({
  items,
  sourceKey,
  docType,
  theme,
  idPrefix,
  documentTypeLabel,
  itemsState,
  dryRun,
  stateOnly = false,
  dkgReq,
  nowIso,
}) {
  let discovered = items.length;
  let ingested = 0;
  let skipped = 0;
  for (const item of items) {
    if (INTAKE_PHI.test(item.title) || INTAKE_PHI.test(item.url) || (item.summary && INTAKE_PHI.test(item.summary))) {
      skipped++;
      continue;
    }
    const urlHash = sha256(item.url).slice(0, 12);
    const entityId = item.entityId || `https://aipharmagent.org/${sourceKey}/${idPrefix}-${urlHash}`;
    const contentHash = sha256(JSON.stringify([entityId, item.title, item.url, item.publishedAt || '', item.summary || ''])).slice(0, 12);
    const prev = itemsState.items[entityId];
    if (prev?.contentHash === contentHash && prev?.shared === true) {
      skipped++;
      continue;
    }
    const entity = ontoEntity({
      id: entityId,
      type: docType,
      title: item.title,
      url: item.url,
      sourceUrl: item.url,
      source: sourceKey,
      sourceSite: new URL(item.url).hostname,
      documentType: documentTypeLabel,
      theme,
      ...(item.summary ? { summaryParagraph: item.summary } : {}),
      ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
      observedAt: nowIso,
      language: item.language || 'fr',
      reviewStatus: 'scraper-extracted',
      publicationStatus: 'scraper-extracted; not human verified',
      needsHumanReview: true,
      humanVerification: 'not-human-verified',
    });
    if (stateOnly) {
      skipped++;
      continue;
    }
    if (!dryRun) {
      const assetName = `${sourceKey}-${idPrefix}-${urlHash}-${contentHash}`;
      await publishSwmAsset({ assetName, entities: [entity], request: dkgReq });
      itemsState.items[entityId] = { contentHash, shared: true, updatedAt: nowIso };
    }
    ingested++;
  }
  return { discovered, ingested, skipped };
}

export async function scrapeTopics({
  only = null,
  dryRun = false,
  stateOnly = false,
  delayMs = DEFAULT_DELAY_MS,
  statePath = DEFAULT_STATE,
  itemsStatePath = DEFAULT_ITEMS,
  lockPath = DEFAULT_LOCK,
  fetchImpl = fetch,
  robotsImpl = robotsPermits,
  dkgReq = dkgRequest,
  dpdRunner = ingestDpdProducts,
  recallsRunner = scrapeHealthCanadaRecalls,
  now = Date.now(),
} = {}) {
  const TOPIC_IDS = [
    'inesss-catalog',
    'opq-catalog',
    'healthcanada-dpd',
    'healthcanada-recalls',
    'msss-piq',
    'legis-quebec',
    'geriatric-hospital',
    'pubmed-quebec',
    'ramq-inspq-status',
  ];
  if (only && !TOPIC_IDS.includes(only)) {
    throw new Error(`Unknown topic "${only}". Expected one of: ${TOPIC_IDS.join(', ')}`);
  }

  let locked = false;
  if (!dryRun) {
    await fs.mkdir(path.dirname(lockPath), { recursive: true, mode: 0o700 });
    await fs.writeFile(lockPath, `${process.pid}\n`, { flag: 'wx', mode: 0o600 });
    locked = true;
  }

  try {
    const prevState = await readJsonOptional(statePath, { version: 1, updatedAt: null, lastRunAt: null, ok: true, topicCount: 0, topics: {} });
    const itemsState = await readJsonOptional(itemsStatePath, { version: 1, items: {} });
    if (!itemsState.items || typeof itemsState.items !== 'object') itemsState.items = {};

    const pace = makeHostPacer(delayMs);
    const nowIso = new Date(now).toISOString();
    const botHeaders = { 'User-Agent': BOT_UA, Accept: 'text/html,application/xhtml+xml' };
    const legisHeaders = { 'User-Agent': LEGIS_UA, Accept: 'text/html,application/xhtml+xml' };
    const topics = { ...(prevState.topics || {}) };

    const countSharedForSources = (prefixes) => Object.entries(itemsState.items).filter(([k, v]) => v?.shared === true && prefixes.some((p) => k.startsWith(p))).length;
    const recordTopic = (id, patch) => {
      const prev = topics[id] || {};
      const publishedCount = Number.isSafeInteger(prev.publishedCount) ? prev.publishedCount : 0;
      const newPublished = Number.isSafeInteger(patch.publishedDelta) ? publishedCount + patch.publishedDelta : (patch.publishedCount ?? publishedCount);
      const { publishedDelta, ...rest } = patch;
      topics[id] = {
        ...prev,
        ...rest,
        checkedAt: nowIso,
        lastRunAt: nowIso,
        ...(patch.status === 'ok' ? { lastSuccessAt: nowIso } : {}),
        publishedCount: newPublished,
      };
    };

    const runIds = only ? [only] : TOPIC_IDS;

    for (const id of runIds) {
      if (id === 'inesss-catalog') {
        try {
          const seeds = [
            { url: 'https://www.inesss.qc.ca/formations-et-outils/outils-cliniques/outils-par-types/guides-dusage-optimal.html', rx: /^\/fileadmin\/doc\/(?:INESSS\/|CDM\/UsageOptimal\/).*\.pdf$/i },
            { url: 'https://www.inesss.qc.ca/formations-et-outils/outils-cliniques/outils-par-types/algorithmes.html', rx: /^\/fileadmin\/doc\/INESSS\/.*\.pdf$/i },
            { url: 'https://www.inesss.qc.ca/publications/repertoire-des-publications.html', rx: /^\/publications\/repertoire-des-publications\/publication\/[^/]+\.html$/i },
            { url: 'https://www.inesss.qc.ca/thematiques/medicaments/medicaments-evaluation-aux-fins-dinscription.html', rx: /^\/thematiques\/medicaments\/medicaments-evaluation-aux-fins-dinscription\/[^?#]+\.html$/i },
          ];
          const found = [];
          const seen = new Set();
          for (const seed of seeds) {
            await pace(seed.url);
            const html = await fetchBounded(seed.url, { fetchImpl, robotsImpl, headers: botHeaders });
            for (const link of extractSameHostLinks(html, seed.url, { pathRegex: seed.rx, limit: 10 })) {
              if (!seen.has(link.url)) { seen.add(link.url); found.push(link); }
            }
          }
          const stats = await publishCatalogItems({
            items: found.slice(0, 25),
            sourceKey: 'inesss',
            docType: 'Publication',
            theme: ['INESSS', 'Usage optimal', 'Outils cliniques'],
            idPrefix: 'pub',
            documentTypeLabel: 'Publication INESSS',
            itemsState,
            dryRun,
            dkgReq,
            nowIso,
          });
          recordTopic(id, { status: 'ok', accessMode: 'public-html-and-pdf-catalog', discovered: stats.discovered, ingested: stats.ingested, skipped: stats.skipped, publishedCount: countSharedForSources(['https://aipharmagent.org/inesss/']), note: 'INESSS GUO, algorithms, and evaluations catalog metadata synced' });
        } catch {
          recordTopic(id, { status: 'degraded', accessMode: 'public-html-and-pdf-catalog', discovered: 0, ingested: 0, skipped: 0, note: 'INESSS catalog sync degraded' });
        }
      }

      if (id === 'opq-catalog') {
        try {
          const seeds = [
            { url: 'https://www.opq.org/documentation/', rx: /^\/wp-content\/uploads\/[^?#]+\.pdf$/i },
            { url: 'https://www.opq.org/materiel-documentation/guide-exercice-activites-prof-pharm/', rx: /^\/(?:wp-content\/uploads\/[^?#]+\.pdf|materiel-documentation\/[^?#]+\/)$/i },
            { url: 'https://www.opq.org/presse/', rx: /^\/presse\/[^/?#]+\/$/i },
          ];
          const found = [];
          const seen = new Set();
          let okSeeds = 0;
          for (const seed of seeds) {
            await pace(seed.url);
            try {
              const html = await fetchBounded(seed.url, { fetchImpl, robotsImpl, headers: botHeaders });
              okSeeds++;
              for (const link of extractSameHostLinks(html, seed.url, { pathRegex: seed.rx, limit: 10 })) {
                if (!seen.has(link.url)) { seen.add(link.url); found.push(link); }
              }
            } catch {
              // Tolerate single-seed failure when other OPQ catalog seeds succeed
            }
          }
          if (okSeeds === 0) throw new Error('All OPQ catalog seeds failed');
          const stats = await publishCatalogItems({
            items: found.slice(0, 25),
            sourceKey: 'opq',
            docType: 'PracticeGuide',
            theme: ['OPQ', 'Pratique professionnelle', 'PL 67'],
            idPrefix: 'guide',
            documentTypeLabel: 'Document OPQ',
            itemsState,
            dryRun,
            stateOnly,
            dkgReq,
            nowIso,
          });
          recordTopic(id, { status: 'ok', accessMode: 'public-html-and-pdf-catalog', discovered: stats.discovered, ingested: stats.ingested, skipped: stats.skipped, publishedCount: countSharedForSources(['https://aipharmagent.org/opq/']), note: 'OPQ guides, standards, and press catalog metadata synced' });
        } catch {
          recordTopic(id, { status: 'degraded', accessMode: 'public-html-and-pdf-catalog', discovered: 0, ingested: 0, skipped: 0, note: 'OPQ catalog sync degraded' });
        }
      }

      if (id === 'healthcanada-dpd') {
        try {
          const res = await dpdRunner({ limit: 25, dryRun, delayMs, fetchImpl, robotsImpl, dkgReq, now });
          recordTopic(id, { status: res.ok ? 'ok' : 'degraded', accessMode: 'ogl-canada-v2-api', discovered: res.totalSeed, ingested: res.ingested, skipped: res.skippedRecent + res.unchanged, publishedCount: res.totalShared ?? res.ingested, note: 'Health Canada DPD ProductMetadata OGL-Canada v2.0 synced' });
        } catch {
          recordTopic(id, { status: 'degraded', accessMode: 'ogl-canada-v2-api', discovered: 0, ingested: 0, skipped: 0, note: 'Health Canada DPD sync degraded' });
        }
      }

      if (id === 'healthcanada-recalls') {
        try {
          const res = await recallsRunner({ limit: 25, dryRun, fetchImpl, robotsImpl, dkgReq, now });
          recordTopic(id, { status: res.ok ? 'ok' : 'degraded', accessMode: 'ogl-canada-v2-opendata', discovered: res.discovered, ingested: res.ingested, skipped: res.skippedRecent, publishedCount: res.totalShared ?? res.ingested, note: 'Health Canada Open Data SafetyAlert feed synced' });
        } catch {
          recordTopic(id, { status: 'degraded', accessMode: 'ogl-canada-v2-opendata', discovered: 0, ingested: 0, skipped: 0, note: 'Health Canada recalls feed degraded' });
        }
      }

      if (id === 'msss-piq') {
        try {
          const url = 'https://msss.gouv.qc.ca/professionnels/vaccination/piq-principales-modifications/';
          await pace(url);
          const html = await fetchBounded(url, { fetchImpl, robotsImpl, headers: botHeaders });
          const links = extractSameHostLinks(html, url, { pathRegex: /^\/professionnels\/vaccination\/piq-principales-modifications\/[^/?#]+\/$/i, limit: 15 });
          const stats = await publishCatalogItems({
            items: links.map((l) => ({ ...l, summary: 'Mise à jour officielle des principales modifications du Protocole d’immunisation du Québec (métadonnées et lien uniquement).' })),
            sourceKey: 'piq',
            docType: 'VaccinationUpdate',
            theme: ['Vaccination', 'PIQ', 'MSSS'],
            idPrefix: 'mod',
            documentTypeLabel: 'Mise à jour PIQ (métadonnées)',
            itemsState,
            dryRun,
            dkgReq,
            nowIso,
          });
          recordTopic(id, { status: 'ok', accessMode: 'public-metadata-and-links-only', discovered: stats.discovered, ingested: stats.ingested, skipped: stats.skipped, publishedCount: countSharedForSources(['https://aipharmagent.org/piq/']), note: 'MSSS PIQ modification index metadata synced' });
        } catch {
          recordTopic(id, { status: 'degraded', accessMode: 'public-metadata-and-links-only', discovered: 0, ingested: 0, skipped: 0, note: 'MSSS PIQ sync degraded' });
        }
      }

      if (id === 'legis-quebec') {
        try {
          const legisUrls = [
            'https://www.legisquebec.gouv.qc.ca/fr/document/lc/P-10',
            'https://www.legisquebec.gouv.qc.ca/fr/document/rc/P-10,%20r.%203.2',
            'https://www.legisquebec.gouv.qc.ca/fr/document/rc/P-10,%20r.%207',
            'https://www.legisquebec.gouv.qc.ca/fr/document/rc/P-10,%20r.%2023',
            'https://www.legisquebec.gouv.qc.ca/fr/document/lc/C-26',
          ];
          const items = [];
          for (const url of legisUrls) {
            await pace(url);
            const html = await fetchBounded(url, { fetchImpl, robotsImpl, headers: legisHeaders });
            const meta = parseLegisMeta(html, url);
            items.push({
              entityId: `https://aipharmagent.org/legal/ref-${sha256(url).slice(0, 12)}`,
              url: meta.url,
              title: meta.title,
              publishedAt: meta.publishedAt,
              summary: `Référence législative LégisQuébec (métadonnées et date de consolidation uniquement${meta.publishedAt ? `: ${meta.publishedAt}` : ''}).`,
            });
          }
          const stats = await publishCatalogItems({
            items,
            sourceKey: 'legal',
            docType: 'LegalReference',
            theme: ['Législation', 'Loi sur la pharmacie', 'Code des professions'],
            idPrefix: 'ref',
            documentTypeLabel: 'Référence LégisQuébec (métadonnées)',
            itemsState,
            dryRun,
            dkgReq,
            nowIso,
          });
          recordTopic(id, { status: 'ok', accessMode: 'public-metadata-and-links-only', discovered: stats.discovered, ingested: stats.ingested, skipped: stats.skipped, publishedCount: countSharedForSources(['https://aipharmagent.org/legal/']), note: 'LegisQuebec consolidation dates and titles synced' });
        } catch {
          recordTopic(id, { status: 'degraded', accessMode: 'public-metadata-and-links-only', discovered: 0, ingested: 0, skipped: 0, note: 'LegisQuebec metadata sync degraded' });
        }
      }

      if (id === 'geriatric-hospital') {
        try {
          let totalDiscovered = 0;
          let totalIngested = 0;
          let totalSkipped = 0;

          const apesUrl = 'https://www.apesquebec.org/actualites';
          await pace(apesUrl);
          const apesHtml = await fetchBounded(apesUrl, { fetchImpl, robotsImpl, headers: botHeaders });
          const apesLinks = extractSameHostLinks(apesHtml, apesUrl, { pathRegex: /^\/actualites\/[^/?#]+$/i, limit: 15 });
          const s1 = await publishCatalogItems({
            items: apesLinks.map((l) => ({ ...l, summary: 'Actualité de l’Association des pharmaciens des établissements de santé du Québec (métadonnées et lien uniquement).' })),
            sourceKey: 'apes',
            docType: 'Publication',
            theme: ['APES', 'Pharmacie hospitalière', 'Québec'],
            idPrefix: 'news',
            documentTypeLabel: 'Actualité APES (métadonnées)',
            itemsState,
            dryRun,
            dkgReq,
            nowIso,
          });
          totalDiscovered += s1.discovered; totalIngested += s1.ingested; totalSkipped += s1.skipped;

          const rushgqUrl = 'https://www.sqgeriatrie.org/';
          await pace(rushgqUrl);
          const rushHtml = await fetchBounded(rushgqUrl, { fetchImpl, robotsImpl, headers: botHeaders });
          const rushLinks = extractSameHostLinks(rushHtml, rushgqUrl, { pathRegex: /^\/(?!wp-).+/i, limit: 10 })
            .filter((l) => /rushgq|colloque|pharmac|geriatr|outil|conference|congres/i.test(`${l.url} ${l.title}`));
          const s2 = await publishCatalogItems({
            items: rushLinks.map((l) => ({ ...l, summary: 'Ressource ou événement gériatrique SQGériatrie / RUSHGQ (métadonnées et lien uniquement).' })),
            sourceKey: 'rushgq',
            docType: 'Presentation',
            theme: ['RUSHGQ', 'Gériatrie', 'Pharmacie'],
            idPrefix: 'res',
            documentTypeLabel: 'Ressource SQGériatrie / RUSHGQ (métadonnées)',
            itemsState,
            dryRun,
            dkgReq,
            nowIso,
          });
          totalDiscovered += s2.discovered; totalIngested += s2.ingested; totalSkipped += s2.skipped;

          recordTopic(id, { status: 'ok', accessMode: 'public-metadata-and-links-only', discovered: totalDiscovered, ingested: totalIngested, skipped: totalSkipped, publishedCount: countSharedForSources(['https://aipharmagent.org/apes/', 'https://aipharmagent.org/rushgq/']), note: 'APES and RUSHGQ/SQGeriatrie metadata synced' });
        } catch {
          recordTopic(id, { status: 'degraded', accessMode: 'public-metadata-and-links-only', discovered: 0, ingested: 0, skipped: 0, note: 'Geriatric/hospital sync degraded' });
        }
      }

      if (id === 'pubmed-quebec') {
        try {
          const term = '("pharmacist"[Title/Abstract] OR "pharmacy"[Title/Abstract] OR "pharmacies"[Title/Abstract]) AND ("Quebec"[Title/Abstract] OR "Québec"[Title/Abstract])';
          const searchUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(term)}&retmax=15&retmode=json&sort=pub+date&tool=pharmasoins`;
          await pace(searchUrl);
          const searchJson = await fetchBounded(searchUrl, {
            fetchImpl,
            robotsImpl,
            checkRobots: false, // Official NCBI E-utilities REST API endpoint (disallows crawlers in robots.txt by design).
            acceptJson: true,
            headers: { 'User-Agent': BOT_UA, Accept: 'application/json' },
          });
          const ids = Array.isArray(searchJson?.esearchresult?.idlist)
            ? searchJson.esearchresult.idlist.filter((x) => /^\d+$/.test(String(x))).slice(0, 15)
            : [];
          let items = [];
          if (ids.length) {
            const sumUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${ids.join(',')}&retmode=json&tool=pharmasoins`;
            await pace(sumUrl);
            const sumJson = await fetchBounded(sumUrl, {
              fetchImpl,
              robotsImpl,
              checkRobots: false,
              acceptJson: true,
              headers: { 'User-Agent': BOT_UA, Accept: 'application/json' },
            });
            items = parsePubmedSummary(sumJson, { limit: 15 });
          }
          const stats = await publishCatalogItems({
            items: items.map((x) => ({
              entityId: `https://aipharmagent.org/pubmed/pmid-${x.pmid}`,
              title: x.title,
              url: x.url,
              publishedAt: x.publishedAt,
              summary: x.summary,
              language: 'en',
            })),
            sourceKey: 'pubmed',
            docType: 'ResearchCitation',
            theme: ['Recherche', 'Pharmacie Québec', 'PubMed'],
            idPrefix: 'pmid',
            documentTypeLabel: 'Citation PubMed (NCBI E-utilities)',
            itemsState,
            dryRun,
            dkgReq,
            nowIso,
          });
          recordTopic(id, { status: 'ok', accessMode: 'ncbi-eutils-metadata-api', discovered: stats.discovered, ingested: stats.ingested, skipped: stats.skipped, publishedCount: countSharedForSources(['https://aipharmagent.org/pubmed/']), note: 'PubMed Quebec pharmacy research citations synced' });
        } catch {
          recordTopic(id, { status: 'degraded', accessMode: 'ncbi-eutils-metadata-api', discovered: 0, ingested: 0, skipped: 0, note: 'PubMed E-utilities sync degraded' });
        }
      }

      if (id === 'ramq-inspq-status') {
        const probes = [
          'https://www.ramq.gouv.qc.ca/fr/professionnels/pharmacien-pharmacienne/infolettres',
          'https://www.inspq.qc.ca/',
          'https://www.penuriesdeproduitsdesante.ca/',
        ];
        const statuses = [];
        for (const u of probes) {
          await pace(u);
          try {
            const r = await fetchImpl(u, { redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { 'User-Agent': BOT_UA } });
            statuses.push(r.status);
            await r.body?.cancel?.().catch(() => {});
          } catch {
            statuses.push(0);
          }
        }
        const allBlocked = statuses.every((s) => s === 403 || s === 401 || s === 429 || s === 0);
        recordTopic(id, {
          status: allBlocked ? 'blocked-403-manual-drop' : 'ok',
          accessMode: 'honest-probe-manual-drop',
          discovered: probes.length,
          ingested: 0,
          skipped: probes.length,
          publishedCount: 0,
          note: allBlocked ? 'RAMQ/INSPQ/Penuries gated by HTTP 403/login; manual drop only' : 'One or more gated portals returned open status',
        });
      }
    }

    const topicList = Object.values(topics);
    const hardFailed = topicList.some((t) => t.status === 'failed');
    const outState = {
      version: 1,
      updatedAt: nowIso,
      lastRunAt: nowIso,
      ok: !hardFailed,
      topicCount: Object.keys(topics).length,
      topics,
    };

    if (!dryRun) {
      await writeAtomic(itemsStatePath, itemsState);
      await writeAtomic(statePath, outState);
    }
    return {
      ok: outState.ok,
      dryRun,
      lastRunAt: nowIso,
      topicCount: runIds.length,
      topics: Object.fromEntries(runIds.map((k) => [k, topics[k]])),
    };
  } finally {
    if (locked) await fs.rm(lockPath, { force: true }).catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let only = null;
  let dryRun = false;
  let stateOnly = false;
  for (const arg of process.argv.slice(2)) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--state-only') stateOnly = true;
    else if (arg.startsWith('--only=')) only = arg.slice(7);
    else throw new Error('Usage: scrape-topics.mjs [--only=TOPIC] [--dry-run] [--state-only]');
  }
  scrapeTopics({ only, dryRun, stateOnly }).then((res) => {
    console.log(JSON.stringify(res, null, 2));
    if (!res.ok) process.exitCode = 1;
  }).catch((err) => {
    console.error(err?.message || 'Topic scraper failed');
    process.exitCode = 1;
  });
}
