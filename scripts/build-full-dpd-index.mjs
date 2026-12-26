#!/usr/bin/env node
/**
 * Builds the full Canadian Marketed Human Health Canada DPD SQLite FTS5 index
 * (`data/dpd-lnhpd-full.sqlite`) directly from Health Canada's official
 * Open Government Licence - Canada v2.0 REST API (`health-products.canada.ca/api/drug/*`).
 *
 * Strictly obeys robots.txt, zero WAF bypass, zero PHI, deterministic atomic write.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFullDpdSqliteIndex } from '../clinical/shared/full-dpd-index.mjs';
import { buildDpdProductUrl } from './health-canada-dpd.mjs';
import { USER_AGENT } from './official-http.mjs';
import { robotsPermits } from './robots.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_OUT = path.join(ROOT, 'data', 'dpd-lnhpd-full.sqlite');
const DPD_API_BASE = 'https://health-products.canada.ca/api/drug';

async function fetchJson(url, { fetchImpl = global.fetch, timeoutMs = 90_000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: {
        'user-agent': USER_AGENT,
        accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function assembleMarketedHumanDpdProducts({
  drugProducts = [],
  activeIngredients = [],
  forms = [],
  routes = [],
  schedules = [],
  therapeuticClasses = [],
} = {}) {
  const marketedHuman = drugProducts.filter((p) => {
    const cls = String(p?.class_name || '').trim().toLowerCase();
    const din = String(p?.drug_identification_number || '').trim();
    return cls === 'human' && /^\d{8}$/.test(din) && Number.isSafeInteger(Number(p?.drug_code));
  });
  const allowedCodes = new Set(marketedHuman.map((p) => Number(p.drug_code)));

  const ingByCode = new Map();
  for (const row of activeIngredients) {
    const code = Number(row?.drug_code);
    if (!allowedCodes.has(code)) continue;
    const name = String(row?.ingredient_name || '').trim();
    const strength = [row?.strength, row?.strength_unit].filter((x) => x !== null && x !== undefined && String(x).trim() !== '').join(' ').trim();
    const label = [name, strength].filter(Boolean).join(' ').trim();
    if (!label) continue;
    let list = ingByCode.get(code);
    if (!list) { list = []; ingByCode.set(code, list); }
    if (!list.includes(label)) list.push(label);
  }

  const formByCode = new Map();
  for (const row of forms) {
    const code = Number(row?.drug_code);
    if (!allowedCodes.has(code)) continue;
    const name = String(row?.pharmaceutical_form_name || '').trim();
    if (!name) continue;
    let list = formByCode.get(code);
    if (!list) { list = []; formByCode.set(code, list); }
    if (!list.includes(name)) list.push(name);
  }

  const routeByCode = new Map();
  for (const row of routes) {
    const code = Number(row?.drug_code);
    if (!allowedCodes.has(code)) continue;
    const name = String(row?.route_of_administration_name || '').trim();
    if (!name) continue;
    let list = routeByCode.get(code);
    if (!list) { list = []; routeByCode.set(code, list); }
    if (!list.includes(name)) list.push(name);
  }

  const schedByCode = new Map();
  for (const row of schedules) {
    const code = Number(row?.drug_code);
    if (!allowedCodes.has(code)) continue;
    const name = String(row?.schedule_name || '').trim();
    if (!name) continue;
    let list = schedByCode.get(code);
    if (!list) { list = []; schedByCode.set(code, list); }
    if (!list.includes(name)) list.push(name);
  }

  const tcByCode = new Map();
  for (const row of therapeuticClasses) {
    const code = Number(row?.drug_code);
    if (!allowedCodes.has(code)) continue;
    if (!tcByCode.has(code)) {
      tcByCode.set(code, {
        atcNumber: String(row?.tc_atc_number || '').trim(),
        atcName: String(row?.tc_atc || '').trim(),
      });
    }
  }

  return marketedHuman
    .map((p) => {
      const code = Number(p.drug_code);
      const tc = tcByCode.get(code) || { atcNumber: '', atcName: '' };
      return {
        drugCode: code,
        din: String(p.drug_identification_number).trim(),
        brandName: String(p.brand_name || '').trim(),
        activeIngredientsText: (ingByCode.get(code) || []).join('; '),
        dosageForm: (formByCode.get(code) || []).join(', '),
        route: (routeByCode.get(code) || []).join(', '),
        companyName: String(p.company_name || '').trim(),
        schedule: (schedByCode.get(code) || []).join(', '),
        atcNumber: tc.atcNumber,
        atcName: tc.atcName,
        productStatus: 'MARKETED',
        sourceUrl: buildDpdProductUrl(code),
      };
    })
    .sort((a, b) => a.drugCode - b.drugCode);
}

function parseCliArgs(argv) {
  const out = { out: DEFAULT_OUT, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) out.out = path.resolve(argv[++i]);
    else if (arg === '--json') out.json = true;
    else if (arg === '--help' || arg === '-h') out.help = true;
  }
  return out;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/build-full-dpd-index.mjs [--out <path>] [--json]');
    process.exit(0);
  }
  const startedAt = Date.now();
  const baseUrl = `${DPD_API_BASE}/drugproduct/?status=2&lang=en&type=json`;
  const allowed = await robotsPermits(baseUrl);
  if (!allowed) {
    throw new Error('robots.txt disallows Health Canada DPD API endpoint (fail closed)');
  }

  const [drugProducts, activeIngredients, forms, routes, schedules, therapeuticClasses] = await Promise.all([
    fetchJson(`${DPD_API_BASE}/drugproduct/?status=2&lang=en&type=json`),
    fetchJson(`${DPD_API_BASE}/activeingredient/?lang=en&type=json`),
    fetchJson(`${DPD_API_BASE}/form/?lang=en&type=json`),
    fetchJson(`${DPD_API_BASE}/route/?lang=en&type=json`),
    fetchJson(`${DPD_API_BASE}/schedule/?lang=en&type=json`),
    fetchJson(`${DPD_API_BASE}/therapeuticclass/?lang=en&type=json`),
  ]);

  const assembled = assembleMarketedHumanDpdProducts({
    drugProducts,
    activeIngredients,
    forms,
    routes,
    schedules,
    therapeuticClasses,
  });
  const res = writeFullDpdSqliteIndex(opts.out, assembled);
  const summary = {
    ok: true,
    ...res,
    elapsedMs: Date.now() - startedAt,
  };
  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`build-full-dpd-index: indexed ${summary.productCount} marketed human Canadian drugs into ${summary.dbPath} in ${summary.elapsedMs} ms`);
  }
}

const isMainModule = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  main().catch((err) => {
    console.error(`build-full-dpd-index error: ${err?.message || String(err)}`);
    process.exit(1);
  });
}
