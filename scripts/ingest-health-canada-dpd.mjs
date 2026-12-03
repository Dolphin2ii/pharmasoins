#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DPD_LICENCE_MANIFEST,
  fetchDpdProduct,
  validateDpdLicenceManifest,
} from './health-canada-dpd.mjs';
import { validateProductMetadataRecord } from './product-metadata-contract.mjs';
import { publishSwmAsset, PHARM } from './swm-publish.mjs';
import { dkgRequest } from './dkg.mjs';
import { robotsPermits } from './robots.mjs';
import { INTAKE_PHI } from './curate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_SEED = path.join(ROOT, 'health-canada-dpd-seed.json');
const DEFAULT_STATE = path.join(ROOT, 'data/collector/dpd-state.json');
const UA = 'PharmaSoinsBot/1.0 (+https://pharmasoins.ca)';
const REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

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

export function formatActiveIngredients(rows) {
  if (!Array.isArray(rows) || !rows.length) return '';
  const parts = [];
  for (const row of rows) {
    const name = typeof row?.ingredient_name === 'string' ? row.ingredient_name.trim() : '';
    if (!name) continue;
    const strength = typeof row?.strength === 'string' ? row.strength.trim() : '';
    const unit = typeof row?.strength_unit_name === 'string' ? row.strength_unit_name.trim() : '';
    const item = strength ? `${name} (${strength}${unit ? ` ${unit}` : ''})` : name;
    if (!parts.includes(item)) parts.push(item);
  }
  const joined = parts.join('; ').replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ').trim().slice(0, 600);
  if (!joined || INTAKE_PHI.test(joined)) return '';
  return joined;
}

async function fetchActiveIngredientsText(drugCode, { fetchImpl, robotsImpl }) {
  const url = `https://health-products.canada.ca/api/drug/activeingredient/?lang=fr&type=json&id=${drugCode}`;
  try {
    if (!(await robotsImpl(url, { fetchImpl }))) return '';
    const r = await fetchImpl(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { 'User-Agent': UA, Accept: 'application/json' },
    });
    if (!r.ok) {
      await r.body?.cancel?.().catch(() => {});
      return '';
    }
    const text = await r.text();
    if (text.length > 512 * 1024) return '';
    return formatActiveIngredients(JSON.parse(text));
  } catch {
    return '';
  }
}

export async function ingestDpdProducts({
  seedPath = DEFAULT_SEED,
  statePath = DEFAULT_STATE,
  products: suppliedProducts,
  limit = 25,
  dryRun = false,
  force = false,
  delayMs = 1500,
  fetchImpl = fetch,
  robotsImpl = robotsPermits,
  dkgReq = dkgRequest,
  now = Date.now(),
} = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Error('limit must be an integer 1..200');
  }
  validateDpdLicenceManifest(DPD_LICENCE_MANIFEST, { now });

  const seed = suppliedProducts ? { products: suppliedProducts } : JSON.parse(await fs.readFile(seedPath, 'utf8'));
  if (!Array.isArray(seed?.products)) throw new Error('Invalid DPD seed file');

  const state = await readJsonOptional(statePath, { version: 1, lastRunAt: null, items: {} });
  if (!state.items || typeof state.items !== 'object') state.items = {};

  const summary = {
    startedAt: new Date(now).toISOString(),
    dryRun,
    totalSeed: seed.products.length,
    attempted: 0,
    ingested: 0,
    skippedRecent: 0,
    unchanged: 0,
    failed: 0,
    errors: [],
    sample: [],
  };

  let fetchedCount = 0;
  for (const item of seed.products) {
    if (summary.attempted >= limit) break;
    const drugCode = Number(item?.drugCode);
    if (!Number.isSafeInteger(drugCode) || drugCode < 1) continue;

    const prev = state.items[String(drugCode)] || null;
    if (!force && prev?.canonicalRecordHash && prev?.lastIngestedAt && (now - Date.parse(prev.lastIngestedAt)) < REFRESH_MS) {
      summary.skippedRecent++;
      continue;
    }

    summary.attempted++;
    if (fetchedCount > 0) await sleep(delayMs);
    fetchedCount++;

    try {
      const previousRevision = prev?.canonicalRecordHash ? { canonicalRecordHash: prev.canonicalRecordHash } : null;
      const record = await fetchDpdProduct({
        drugCode,
        manifest: DPD_LICENCE_MANIFEST,
        fetchImpl,
        robotsImpl,
        previousRevision,
        now,
      });
      validateProductMetadataRecord(record);

      const ingredients = await fetchActiveIngredientsText(drugCode, { fetchImpl, robotsImpl });
      const extraQuads = [
        {
          subject: record['@id'],
          predicate: `${PHARM}recordJson`,
          object: JSON.stringify(JSON.stringify(record)),
        },
        ...(ingredients ? [{
          subject: record['@id'],
          predicate: `${PHARM}activeIngredientsText`,
          object: JSON.stringify(ingredients),
        }] : []),
      ];

      if (prev?.canonicalRecordHash === record.canonicalRecordHash && prev?.shared === true && !force) {
        summary.unchanged++;
        state.items[String(drugCode)] = {
          ...prev,
          lastCheckedAt: new Date(now).toISOString(),
        };
        continue;
      }

      if (!dryRun) {
        const assetName = `hc-dpd-${record.drugCode}-${record.canonicalRecordHash.slice(0, 12)}`;
        await publishSwmAsset({
          assetName,
          entities: [record],
          extraQuads,
          request: dkgReq,
        });
        state.items[String(drugCode)] = {
          drugCode: record.drugCode,
          din: record.din,
          brandName: record.brandName,
          canonicalRecordHash: record.canonicalRecordHash,
          assetName,
          shared: true,
          lastIngestedAt: new Date(now).toISOString(),
          lastCheckedAt: new Date(now).toISOString(),
        };
      }
      summary.ingested++;
      if (summary.sample.length < 5) {
        summary.sample.push({ drugCode: record.drugCode, din: record.din, brandName: record.brandName, ingredients });
      }
    } catch (error) {
      summary.failed++;
      summary.errors.push({ drugCode, category: error?.category || 'dpd-ingest-error' });
    }
  }

  state.lastRunAt = new Date().toISOString();
  if (!dryRun) {
    await writeAtomic(statePath, state);
  }
  summary.totalShared = Object.values(state.items).filter((x) => x?.shared === true).length;
  summary.finishedAt = new Date().toISOString();
  summary.ok = summary.failed === 0;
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
    else throw new Error('Usage: ingest-health-canada-dpd.mjs [--limit=N] [--dry-run] [--force]');
  }
  ingestDpdProducts({ limit, dryRun, force }).then((res) => {
    console.log(JSON.stringify(res, null, 2));
    if (!res.ok) process.exitCode = 1;
  }).catch((err) => {
    console.error(err?.message || 'DPD ingest failed');
    process.exitCode = 1;
  });
}
