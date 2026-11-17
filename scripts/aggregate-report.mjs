#!/usr/bin/env node
// Owner-side collection/reporting for explicitly authorized, locally created aggregates. Pharmacies
// export versioned batches; the owner merges them with stable identity (batch id + revision), applies
// superseding corrections by subtracting the replaced batch, refuses a second authorization contract
// in one report, re-checks small cells fail-closed, and prints no patient/case identifier. This is a
// reporting step, not a central clinical store: the batches contain no PHI by contract.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { canonicalJson } from '../clinical/shared/envelope.mjs';

export const AGGREGATE_SCHEMA = 'aipharmagent.analytics.aggregate';
export const AGGREGATE_VERSION = 1;
export const COUNTERS = [
  'consultationsSubmitted', 'intakeSubmitted', 'callbacksBooked', 'consultationsCompleted',
  'followUpsCompleted', 'cancellations', 'intakeExpired', 'intakeRevoked',
];
const REQUIRED_EXCLUSIONS = [
  'patient-or-case-identifiers', 'free-text', 'clinical-descriptions', 'exact-appointment-times',
  'raw-event-stream', 'hashed-identifiers',
];

function assertBatch(batch, minimumCell) {
  if (!batch || typeof batch !== 'object' || Array.isArray(batch)) throw new Error('batch-invalid');
  if (batch.schema !== AGGREGATE_SCHEMA || batch.version !== AGGREGATE_VERSION) throw new Error('batch-schema-refused');
  if (typeof batch.batchId !== 'string' || !/^[A-Za-z0-9_-]{4,80}$/.test(batch.batchId)) throw new Error('batch-id-refused');
  if (!Number.isInteger(batch.revision) || batch.revision < 1) throw new Error('batch-revision-refused');
  if (typeof batch.pharmacyId !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(batch.pharmacyId)) throw new Error('batch-pharmacy-refused');
  if (!batch.period || typeof batch.period.from !== 'string' || typeof batch.period.to !== 'string'
    || !(Date.parse(batch.period.from) < Date.parse(batch.period.to))) throw new Error('batch-period-refused');
  if (!batch.contract || typeof batch.contract.ref !== 'string' || !batch.contract.ref.trim()) throw new Error('batch-authorization-refused');
  if (!Array.isArray(batch.excluded) || !REQUIRED_EXCLUSIONS.every((value) => batch.excluded.includes(value))) {
    throw new Error('batch-exclusions-refused');
  }
  const counters = batch.counters && typeof batch.counters === 'object' && !Array.isArray(batch.counters)
    ? batch.counters : {};
  for (const [key, value] of Object.entries(counters)) {
    if (!COUNTERS.includes(key)) throw new Error('batch-field-refused');
    if (!Number.isInteger(value) || value < 0) throw new Error('batch-counter-refused');
    // The exporter suppresses small cells; a receiver that sees one must refuse, not publish it.
    if (value > 0 && value < minimumCell) throw new Error('batch-small-cell-refused');
  }
  const suppressed = batch.suppressedSmallCells;
  if (suppressed !== null && suppressed !== undefined) {
    if (!Number.isInteger(suppressed.cells) || suppressed.cells < 0) throw new Error('batch-suppression-refused');
  }
  return {
    identity: `${batch.batchId}:${batch.revision}`,
    digest: canonicalJson(batch),
    batch,
  };
}

export function mergeBatches(batches, { minimumCell = 5 } = {}) {
  if (!Array.isArray(batches) || batches.length === 0) throw new Error('no-batches');
  const byIdentity = new Map();
  for (const batch of batches) {
    const entry = assertBatch(batch, minimumCell);
    const existing = byIdentity.get(entry.identity);
    if (existing && existing.digest !== entry.digest) throw new Error('batch-identity-conflict');
    byIdentity.set(entry.identity, entry);
  }
  const contract = [...byIdentity.values()][0].batch.contract.ref;
  for (const entry of byIdentity.values()) {
    if (entry.batch.contract.ref !== contract) throw new Error('mixed-authorization-refused');
  }
  // Apply corrections: a later batch that supersedes an earlier identity replaces its contribution.
  const superseded = new Set();
  for (const entry of byIdentity.values()) {
    const target = entry.batch.supersedes;
    if (typeof target === 'string' && byIdentity.has(target)) superseded.add(target);
  }
  const active = [...byIdentity.values()].filter((entry) => !superseded.has(entry.identity));
  const totals = Object.fromEntries(COUNTERS.map((key) => [key, 0]));
  const perPharmacy = {};
  let suppressedCells = 0;
  let earliest = null;
  let latest = null;
  for (const entry of active) {
    const { batch } = entry;
    const pharmacy = perPharmacy[batch.pharmacyId] ?? {};
    for (const key of COUNTERS) {
      const value = Number(batch.counters?.[key] ?? 0);
      totals[key] += value;
      pharmacy[key] = (pharmacy[key] ?? 0) + value;
    }
    perPharmacy[batch.pharmacyId] = pharmacy;
    suppressedCells += Number(batch.suppressedSmallCells?.cells ?? 0);
    if (!earliest || batch.period.from < earliest) earliest = batch.period.from;
    if (!latest || batch.period.to > latest) latest = batch.period.to;
  }
  const retained = [...byIdentity.values()].find((entry) => !superseded.has(entry.identity))?.batch;
  return {
    schema: 'aipharmagent.analytics.owner-report',
    version: 1,
    generatedAt: new Date().toISOString(),
    contract: {
      ref: contract,
      approvedAt: retained?.contract?.approvedAt ?? '',
      retentionDays: retained?.contract?.retentionDays ?? null,
    },
    period: { from: earliest, to: latest },
    pharmacies: Object.keys(perPharmacy).sort(),
    totals: {
      ...totals,
      followedUp: totals.callbacksBooked + totals.consultationsCompleted + totals.followUpsCompleted,
    },
    perPharmacy,
    suppressedSmallCells: suppressedCells > 0 ? { cells: suppressedCells, rule: `minimum-cell-${minimumCell}` } : null,
    batches: { total: byIdentity.size, active: active.length, superseded: superseded.size },
    excluded: REQUIRED_EXCLUSIONS,
  };
}

export function readBatchFiles(paths) {
  const batches = [];
  for (const file of paths) {
    const stat = fs.statSync(file);
    const files = stat.isDirectory()
      ? fs.readdirSync(file).filter((name) => name.endsWith('.json')).map((name) => path.join(file, name))
      : [file];
    for (const target of files) {
      const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
      batches.push(parsed.batch ?? parsed);
    }
  }
  return batches;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (!args.length) {
    console.error('usage: scripts/aggregate-report.mjs <batch.json|directory> ... [--minimum-cell 5] [--out report.json]');
    process.exit(2);
  }
  const option = (name, fallback) => {
    const index = args.indexOf(`--${name}`);
    return index >= 0 ? args[index + 1] : fallback;
  };
  const out = option('out', null);
  const minimumCell = Number(option('minimum-cell', '5'));
  const files = args.filter((value, index) => !value.startsWith('--') && !(index > 0 && args[index - 1].startsWith('--')));
  try {
    const report = mergeBatches(readBatchFiles(files), { minimumCell });
    const text = `${JSON.stringify(report, null, 2)}\n`;
    if (out) fs.writeFileSync(path.resolve(out), text, { mode: 0o600 });
    process.stdout.write(text);
  } catch (error) {
    console.error(`aggregate-report: ${error?.message || 'failed'}`);
    process.exitCode = 1;
  }
}
