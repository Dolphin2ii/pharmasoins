// Local analytics and the explicitly authorized aggregate export. Local reporting always works and
// describes workflow events (received, booked, completed, follow-up done) rather than inferring care
// or payment. The global aggregate is a different product: it is refused unless the deployment
// records a named authorization, it carries no patient/case ids, no free text, no exact appointment
// times and no event stream, it suppresses small cells, and it states its contract and retention.
import { canonicalJson } from '../clinical/shared/envelope.mjs';

export const AGGREGATE_SCHEMA = 'aipharmagent.analytics.aggregate';
export const AGGREGATE_VERSION = 1;
const COUNTERS = [
  'consultationsSubmitted', 'intakeSubmitted', 'callbacksBooked', 'consultationsCompleted',
  'followUpsCompleted', 'cancellations', 'intakeExpired', 'intakeRevoked',
];

function offsetMinutes(timeZone, date) {
  // Format the instant in the target zone, rebuild it as if it were UTC, and take the difference.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  const asUtc = Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day),
    Number(values.hour), Number(values.minute), Number(values.second));
  return (asUtc - date.getTime()) / 60_000;
}

/** Exact local-day bounds (handles DST by re-checking the offset at the computed instant). */
export function localDayBounds(dateText, timeZone = 'America/Toronto') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateText ?? ''))) throw new Error('period-invalid');
  try { new Intl.DateTimeFormat('en-CA', { timeZone }); } catch { throw new Error('timezone-invalid'); }
  const [year, month, day] = dateText.split('-').map(Number);
  const normalized = new Date(Date.UTC(year, month - 1, day));
  if (normalized.getUTCFullYear() !== year || normalized.getUTCMonth() !== month - 1 || normalized.getUTCDate() !== day) {
    throw new Error('period-invalid');
  }
  const startGuess = Date.UTC(year, month - 1, day, 12, 0, 0);
  const startOffset = offsetMinutes(timeZone, new Date(startGuess));
  let from = new Date(Date.UTC(year, month - 1, day) - startOffset * 60_000);
  // A DST change can move the offset by an hour: recompute once at the candidate instant.
  const corrected = offsetMinutes(timeZone, from);
  if (corrected !== startOffset) from = new Date(Date.UTC(year, month - 1, day) - corrected * 60_000);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  const nextOffset = offsetMinutes(timeZone, next);
  const to = new Date(Date.UTC(year, month - 1, day + 1) - nextOffset * 60_000);
  return { from: from.toISOString(), to: to.toISOString(), timeZone };
}

function count(db, sql, ...params) {
  return Number(db.prepare(sql).get(...params).count);
}

/** Workflow measures for one pharmacy and one period. Missing evidence is stated, never guessed. */
export function localMeasures({ store, intake, pharmacyId, from, to }) {
  if (!store || typeof store.getPharmacy !== 'function') throw new Error('store-required');
  if (!store.getPharmacy(pharmacyId)) throw new Error('pharmacy-unavailable');
  if (!(Date.parse(from) < Date.parse(to))) throw new Error('period-invalid');
  const consultations = store.db;
  const measures = {
    consultationsSubmitted: {
      count: count(consultations, "SELECT COUNT(*) AS count FROM consultations WHERE pharmacy_id = ? AND submitted_at >= ? AND submitted_at < ?", pharmacyId, from, to),
    },
    callbacksBooked: {
      count: count(consultations, "SELECT COUNT(*) AS count FROM calendar_blocks WHERE pharmacy_id = ? AND state = 'booked' AND updated_at >= ? AND updated_at < ?", pharmacyId, from, to),
    },
    consultationsCompleted: {
      count: count(consultations, "SELECT COUNT(*) AS count FROM consultations WHERE pharmacy_id = ? AND completed_at >= ? AND completed_at < ?", pharmacyId, from, to),
    },
    followUpsCompleted: {
      count: count(consultations, "SELECT COUNT(*) AS count FROM consultation_follow_ups WHERE pharmacy_id = ? AND completed_at >= ? AND completed_at < ?", pharmacyId, from, to),
    },
    cancellations: {
      count: count(consultations, "SELECT COUNT(*) AS count FROM consultations WHERE pharmacy_id = ? AND status = 'cancelled' AND updated_at >= ? AND updated_at < ?", pharmacyId, from, to),
    },
    // There is no attendance record and no billing/payment record in this system. Reporting them as
    // zero would be a false measurement, so they are stated as absent capabilities.
    attended: { state: 'not-recorded' },
    billed: { state: 'not-recorded' },
    paid: { state: 'not-recorded' },
    // Time saved cannot be inferred from a form duration. Only measured usage is reported.
    measuredUsage: {
      intakeFormsSubmitted: intake ? intake.countEvents({ pharmacyId, kind: 'intake-submitted', from, to }) : 0,
    },
    estimatedTimeSaved: { state: 'not-calculated', reason: 'no-validated-baseline' },
  };
  return { ok: true, period: { from, to }, measures };
}

/**
 * Build one versioned aggregate for an explicitly authorized export. Returns a Refusal object rather
 * than a partial payload when the contract, period or cell size is not acceptable.
 */
export function buildAggregate({
  store, intake, pharmacyId, from, to, timeZone = 'America/Toronto',
  authorization = null, batchId, revision = 1, supersedes = null, generatedAt = new Date().toISOString(),
  minimumCell = 5, minimumTotal = 20,
}) {
  if (!authorization || authorization.approved !== true) return { ok: false, code: 'analytics-unauthorized' };
  if (typeof authorization.contractRef !== 'string' || !authorization.contractRef.trim()) {
    return { ok: false, code: 'analytics-unauthorized' };
  }
  if (typeof batchId !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(batchId)) return { ok: false, code: 'batch-invalid' };
  if (!Number.isInteger(revision) || revision < 1) return { ok: false, code: 'revision-invalid' };
  if (Date.parse(from) >= Date.parse(to)) return { ok: false, code: 'period-invalid' };
  if (Date.parse(to) - Date.parse(from) > 366 * 24 * 60 * 60 * 1000) return { ok: false, code: 'period-invalid' };
  let local;
  try {
    local = localMeasures({ store, intake, pharmacyId, from, to });
  } catch (error) {
    return { ok: false, code: error?.message || 'analytics-failed' };
  }
  const raw = {};
  for (const key of COUNTERS) {
    const entry = local.measures[key];
    raw[key] = typeof entry?.count === 'number' ? entry.count : 0;
  }
  const total = Object.values(raw).reduce((sum, value) => sum + value, 0);
  if (total < minimumTotal) return { ok: false, code: 'analytics-low-count' };
  const counters = {};
  let suppressed = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (value > 0 && value < minimumCell) suppressed += value;
    else if (value > 0) counters[key] = value;
  }
  return {
    ok: true,
    batch: {
      schema: AGGREGATE_SCHEMA,
      version: AGGREGATE_VERSION,
      batchId,
      revision,
      supersedes: typeof supersedes === 'string' ? supersedes : null,
      pharmacyId,
      period: { from, to, timeZone },
      generatedAt,
      counters,
      // Small cells are summed rather than published per label; nothing identifies a person or case.
      suppressedSmallCells: suppressed > 0 ? { cells: suppressed, rule: `minimum-cell-${minimumCell}` } : null,
      excluded: [
        'patient-or-case-identifiers', 'free-text', 'clinical-descriptions', 'exact-appointment-times',
        'raw-event-stream', 'hashed-identifiers',
      ],
      contract: {
        ref: authorization.contractRef.trim().slice(0, 200),
        approvedAt: String(authorization.approvedAt ?? '').slice(0, 40),
        retentionDays: Number.isInteger(authorization.retentionDays) ? authorization.retentionDays : null,
        minimumCell,
        minimumTotal,
      },
    },
  };
}

/** Stable identity for de-duplication: one batch revision is applied once. */
export function aggregateIdentity(batch) {
  if (!batch || batch.schema !== AGGREGATE_SCHEMA) throw new Error('aggregate-invalid');
  return `${batch.batchId}:${batch.revision}`;
}

/** A deterministic digest so a receiver can detect a changed payload for the same identity. */
export function aggregateDigest(batch) {
  return canonicalJson(batch);
}
