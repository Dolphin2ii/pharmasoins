#!/usr/bin/env node
// Local MCP bridge for the Pharmasoins pharmacy workspace. It is read-only for clinical dossiers
// except explicit zero-PII follow-up scheduling (`create_case_followup`), and never writes patient
// notes, assessments, or nominative fields. Every payload entering or leaving the bridge is screened
// for nominative fields and identifier patterns so schema drift fails closed before network egress.
//
// Environment:
//   PHARMASOINS_ORIGIN        pharmacy workspace origin (default http://127.0.0.1:8795)
//   PHARMASOINS_STAFF_COOKIE  staff session cookie, either `__Host-ps_consultation_staff=...` or the bare value
//   PHARMASOINS_MCP_URL       optional read-only clinical SWM MCP endpoint
//   AIPHARMAGENT_READER_TOKEN optional private reader token for that endpoint
//   PHARMASOINS_MCP_HTTP_PORT optional HTTP mode port (default 8796)
//   PHARMASOINS_GRAPH_PATH    optional local SQLite zero-PII knowledge graph path
//
// Usage: node scripts/pharmacy-mcp.mjs [--http]
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { INTAKE_PHI } from './curate.mjs';
import { createPharmacyCaseGraph } from './pharmacy-graph.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_GRAPH_PATH = path.join(ROOT, 'data', 'pharmacy-case-graph.sqlite');

const VERSION = '0.1.0';
const SERVER_NAME = 'pharmasoins-pharmacy';
const DEFAULT_ORIGIN = 'http://127.0.0.1:8795';
const TIME_ZONE = 'America/Toronto';
const SLOT_MINUTES = 30;
const QUEUE_PATH = '/relay/v1/handoff/pharmacy-ai-queue';
const CASE_PATH = '/relay/v1/handoff/pharmacy-case-ai';
const HOURS_PATH = '/relay/v1/handoff/pharmacy-hours';
const FOLLOWUP_CREATE_PATH = '/relay/v1/handoff/pharmacy-followup-create-by-case';

// Nominative fields that must never cross this bridge, compared on a normalized key so firstName,
// first_name and FIRST NAME are all caught.
const PII_FIELDS = new Set([
  'firstname', 'lastname', 'fullname', 'ramq', 'dateofbirth', 'birthdate', 'dob',
  'phone', 'phonenumber', 'telephone', 'email', 'emailaddress', 'address', 'postalcode', 'zipcode',
]);
const COMPLETED_STATES = new Set(['completed', 'complete', 'intervened', 'intervention', 'resolved', 'served', 'done', 'closed']);

const normalizeField = (key) => String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
const isEmptyValue = (value) => value === null || value === undefined || value === ''
  || (Array.isArray(value) && value.length === 0);

const json = (data) => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });

function collectPii(value, path, found) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectPii(item, `${path}[${index}]`, found));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, item] of Object.entries(value)) {
    const at = `${path}.${key}`;
    if (PII_FIELDS.has(normalizeField(key))) {
      if (!isEmptyValue(item)) found.push(at);
      continue;
    }
    collectPii(item, at, found);
  }
}

// Throws when any nominative field still carries a value. Exported so a test can prove the guard works
// without starting a transport.
export function assertZeroPiiPayload(value, path = '$') {
  const found = [];
  collectPii(value, path, found);
  if (found.length) {
    const error = new Error(`pii-fields-present: ${found.join(', ')}`);
    error.code = 'pii-fields-present';
    error.fields = found;
    throw error;
  }
  return value;
}

function stripPiiFields(value, path = '$', removed = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => stripPiiFields(item, `${path}[${index}]`, removed));
    return removed;
  }
  if (!value || typeof value !== 'object') return removed;
  for (const key of Object.keys(value)) {
    if (PII_FIELDS.has(normalizeField(key))) {
      if (!isEmptyValue(value[key])) removed.push(`${path}.${key}`);
      delete value[key];
      continue;
    }
    stripPiiFields(value[key], `${path}.${key}`, removed);
  }
  return removed;
}

// Strip known nominative fields, warn without ever printing a value, then fail if anything survived.
function sanitize(payload, label) {
  const removed = stripPiiFields(payload);
  if (removed.length) console.error(`pharmacy-mcp: stripped ${removed.length} nominative field(s) from ${label}`);
  assertZeroPiiPayload(payload, label);
  return payload;
}

const OUTBOUND_RAMQ_RE = /(?<![\p{L}\p{N}])(?!(?:PMID|ISSN|ISBN)(?![\p{L}\p{N}]))(?:[A-Z]{4}(?:\d{8}|[\s-]\d{4}[\s-]\d{4})|[a-z]{4}\d{8})(?![\p{L}\p{N}])/u;
const OUTBOUND_PHONE_RE = /(?<!\d)(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}(?!\d)/;
const OUTBOUND_EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

export function assertNoOutboundPiiText(value, label = '$') {
  if (typeof value === 'string') {
    if (
      INTAKE_PHI.test(value)
      || OUTBOUND_RAMQ_RE.test(value)
      || OUTBOUND_PHONE_RE.test(value)
      || OUTBOUND_EMAIL_RE.test(value)
    ) {
      const error = new Error(`pii-text-refused: ${label}`);
      error.code = 'pii-text-refused';
      throw error;
    }
    return value;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutboundPiiText(item, `${label}[${index}]`));
    return value;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      assertNoOutboundPiiText(item, `${label}.${key}`);
    }
  }
  return value;
}

function cookieHeader(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  return value.includes('=') ? value : `__Host-ps_consultation_staff=${value}`;
}

function createClient({ origin, staffCookie, fetchImpl }) {
  const base = String(origin || DEFAULT_ORIGIN).replace(/\/+$/, '');
  const cookie = cookieHeader(staffCookie);
  async function request(pathname, { method = 'GET', body } = {}) {
    const headers = { accept: 'application/json', origin: base };
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetchImpl(base + pathname, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let payload = null;
    try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
    if (!response.ok) {
      const error = new Error(`pharmacy-api ${response.status} on ${pathname}`);
      error.status = response.status;
      error.code = payload?.code || 'pharmacy-api-error';
      throw error;
    }
    if (payload === null || typeof payload !== 'object') {
      throw new Error(`pharmacy-api returned a non-JSON body on ${pathname}`);
    }
    return payload;
  }
  return { origin: base, request };
}

function summarizeFollowUpCounts(followUps) {
  let pending = 0;
  let completed = 0;
  for (const item of followUps) {
    const status = String(item?.status ?? '').toLowerCase();
    if (status === 'completed') completed += 1;
    else if (status !== 'cancelled') pending += 1;
  }
  return { total: followUps.length, pending, completed };
}

function queueShape(payload) {
  const source = payload && typeof payload === 'object' ? payload : {};
  const nested = source.queue && typeof source.queue === 'object' ? source.queue : {};
  const cases = [source.cases, nested.cases, source.items, source.dossiers]
    .find((value) => Array.isArray(value)) || [];
  const followUps = [source.followUps, nested.followUps]
    .find((value) => Array.isArray(value)) || [];
  const explicitMissed = [source.missedPl67Candidates, nested.missedPl67Candidates, source.missedCandidates]
    .find((value) => Array.isArray(value));
  return {
    cases,
    followUps,
    missedPl67Candidates: explicitMissed || [],
    hasExplicitMissed: Boolean(explicitMissed),
    followUpCounts: source.followUpCounts ?? nested.followUpCounts ?? summarizeFollowUpCounts(followUps),
    generatedAt: source.generatedAt ?? nested.generatedAt ?? null,
  };
}

const stateOf = (item) => String(item?.status ?? item?.state ?? item?.stage ?? '').toLowerCase();

function hasConfirmedPl67(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.pl67Confirmed === true || item.pl67Documented === true || item.pl67Complete === true) return true;
  const claim = item.pl67 ?? item.claim ?? null;
  if (claim === true) return true;
  if (claim && typeof claim === 'object') {
    if (claim.confirmed === true || claim.documented === true || claim.complete === true) return true;
    if (String(claim.status ?? '').toLowerCase() === 'confirmed') return true;
  }
  return false;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validIsoDate(date) {
  if (!DATE_RE.test(date)) return false;
  const [year, month, day] = date.split('-').map(Number);
  const value = new Date(Date.UTC(year, month - 1, day));
  return value.getUTCFullYear() === year && value.getUTCMonth() === month - 1 && value.getUTCDate() === day;
}

const partsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function zonedParts(instant) {
  const parts = Object.fromEntries(partsFormatter.formatToParts(instant)
    .filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    hour: Number(parts.hour) % 24, minute: Number(parts.minute), second: Number(parts.second),
  };
}

// Convert a wall-clock time on a Toronto calendar date into the matching instant, DST included.
function zonedTimeToUtc(date, time) {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute, 0);
  const guess = zonedParts(new Date(target));
  const asIfUtc = Date.UTC(guess.year, guess.month - 1, guess.day, guess.hour, guess.minute, guess.second);
  return new Date(target - (asIfUtc - target));
}

function toDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value);
  if (typeof value !== 'string') return null;
  if (DATE_RE.test(value)) return null; // a bare date is not a slot
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const HOUR_START_KEYS = ['start', 'open', 'opens', 'from', 'startTime'];
const HOUR_END_KEYS = ['end', 'close', 'closes', 'to', 'endTime'];
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_KEY_SET = new Set(DAY_KEYS);

function collectHourEntries(node, date, out, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node)) { node.forEach((item) => collectHourEntries(item, date, out, depth + 1)); return; }
  const ownDate = typeof node.date === 'string' ? node.date.slice(0, 10)
    : typeof node.day === 'string' ? node.day.slice(0, 10) : null;
  if (!ownDate || ownDate === date) {
    if (HOUR_START_KEYS.some((key) => typeof node[key] === 'string')) out.push(node);
  }
  for (const [key, value] of Object.entries(node)) {
    if (!value || typeof value !== 'object') continue;
    if (key === date) {
      if (Array.isArray(value)) value.forEach((item) => { if (item && typeof item === 'object') out.push(item); });
      else out.push(value);
      continue;
    }
    collectHourEntries(value, date, out, depth + 1);
  }
}

function windowsForDate(payload, date) {
  const daysMap = (payload?.openingHours?.days && typeof payload.openingHours.days === 'object' && !Array.isArray(payload.openingHours.days))
    ? payload.openingHours.days
    : ((payload?.days && typeof payload.days === 'object' && !Array.isArray(payload.days)) ? payload.days : null);
  if (daysMap && Object.keys(daysMap).some((key) => DAY_KEY_SET.has(key))) {
    const [year, month, day] = date.split('-').map(Number);
    const dayKey = DAY_KEYS[new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay()];
    const entry = daysMap[dayKey];
    if (!entry || entry.closed === true || entry.open === false) return [];
    const start = HOUR_START_KEYS.map((key) => entry[key])
      .find((value) => typeof value === 'string' && /^\d{1,2}:\d{2}$/.test(value));
    const end = HOUR_END_KEYS.map((key) => entry[key])
      .find((value) => typeof value === 'string' && /^\d{1,2}:\d{2}$/.test(value));
    if (!start || !end) return [];
    const pad = (value) => (value.length === 4 ? `0${value}` : value);
    const from = pad(start);
    const to = pad(end);
    return from < to ? [{ start: from, end: to }] : [];
  }
  const entries = [];
  collectHourEntries(payload, date, entries);
  const windows = [];
  for (const entry of entries) {
    if (entry.closed === true || entry.open === false) continue;
    const start = HOUR_START_KEYS.map((key) => entry[key])
      .find((value) => typeof value === 'string' && /^\d{1,2}:\d{2}$/.test(value));
    const end = HOUR_END_KEYS.map((key) => entry[key])
      .find((value) => typeof value === 'string' && /^\d{1,2}:\d{2}$/.test(value));
    if (!start || !end) continue;
    const pad = (value) => (value.length === 4 ? `0${value}` : value);
    const from = pad(start);
    const to = pad(end);
    if (from >= to) continue;
    windows.push({ start: from, end: to });
  }
  return windows.sort((a, b) => a.start.localeCompare(b.start));
}

function collectBookedRanges(node, ranges, slotMinutes = SLOT_MINUTES, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node)) { node.forEach((item) => collectBookedRanges(item, ranges, slotMinutes, depth + 1)); return; }
  const starts = ['bookingStart', 'startAt', 'startsAt', 'from', 'slot', 'scheduledFor', 'appointmentAt'];
  const ends = ['bookingEnd', 'endAt', 'endsAt', 'to', 'slotEnd'];
  const startValue = starts.map((key) => node[key]).find((value) => value !== undefined && value !== null);
  const endValue = ends.map((key) => node[key]).find((value) => value !== undefined && value !== null);
  const start = toDate(startValue);
  if (start) {
    const end = toDate(endValue) ?? new Date(start.getTime() + slotMinutes * 60_000);
    if (end > start) ranges.push([start, end]);
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') collectBookedRanges(value, ranges, slotMinutes, depth + 1);
  }
}

function buildSlots(date, windows, booked, slotMinutes = SLOT_MINUTES) {
  const slots = [];
  const stepMs = slotMinutes * 60_000;
  for (const window of windows) {
    const windowStart = zonedTimeToUtc(date, window.start);
    const windowEnd = zonedTimeToUtc(date, window.end);
    for (let start = windowStart.getTime(); start + stepMs <= windowEnd.getTime(); start += stepMs) {
      const end = start + stepMs;
      if (booked.some(([from, to]) => start < to.getTime() && end > from.getTime())) continue;
      const local = zonedParts(new Date(start));
      slots.push({
        start: new Date(start).toISOString(),
        end: new Date(end).toISOString(),
        label: `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`,
      });
    }
  }
  return slots;
}

function parseRpcPayload(text, contentType) {
  if (!text) return null;
  if (String(contentType).includes('text/event-stream')) {
    const messages = text.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean)
      .map((data) => { try { return JSON.parse(data); } catch { return null; } })
      .filter(Boolean);
    return messages.findLast((message) => message.id !== undefined) ?? messages[0] ?? null;
  }
  try { return JSON.parse(text); } catch { return null; }
}

// Best-effort JSON-RPC bridge (initialize + initialized + tools/call) to the optional read-only graph.
function createEvidenceClient({ url, token, fetchImpl }) {
  const endpoint = typeof url === 'string' ? url.trim() : '';
  const bearer = typeof token === 'string' ? token.trim() : '';
  if (!endpoint) return null;
  let sessionId = null;
  let initialized = false;
  let nextId = 1;
  async function rpc(method, params, notify = false) {
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    };
    if (sessionId) headers['mcp-session-id'] = sessionId;
    const body = notify
      ? { jsonrpc: '2.0', method, params }
      : { jsonrpc: '2.0', id: nextId++, method, params };
    const response = await fetchImpl(endpoint, { method: 'POST', headers, body: JSON.stringify(body) });
    const assigned = response.headers.get('mcp-session-id');
    if (assigned) sessionId = assigned;
    const text = await response.text();
    if (notify) return null;
    const payload = parseRpcPayload(text, response.headers.get('content-type') || '');
    if (!payload) throw new Error(`mcp ${method} returned no JSON-RPC payload`);
    if (payload.error) throw new Error(payload.error.message || `mcp ${method} failed`);
    return payload.result;
  }
  async function initialize() {
    await rpc('initialize', {
      protocolVersion: '2025-06-18', capabilities: {},
      clientInfo: { name: SERVER_NAME, version: VERSION },
    });
    await rpc('notifications/initialized', undefined, true);
  }
  return {
    async call(name, args) {
      if (!initialized) {
        await initialize();
        initialized = true;
      }
      return rpc('tools/call', { name, arguments: args });
    },
  };
}

export function createPharmacyMcpServer(options = {}) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? options.fetch ?? globalThis.fetch;
  const client = createClient({
    origin: options.origin ?? env.PHARMASOINS_ORIGIN ?? DEFAULT_ORIGIN,
    staffCookie: options.staffCookie ?? env.PHARMASOINS_STAFF_COOKIE ?? '',
    fetchImpl,
  });
  const evidence = options.evidence ?? createEvidenceClient({
    url: options.evidenceUrl ?? env.PHARMASOINS_MCP_URL ?? (env.MCP_ORIGIN ? `${String(env.MCP_ORIGIN).replace(/\/$/, '')}/mcp` : ''),
    token: options.evidenceToken ?? env.AIPHARM_READER_TOKEN ?? env.AIPHARMAGENT_READER_TOKEN,
    fetchImpl,
  });
  let lazyGraph = options.graph ?? null;
  const ownedGraph = !options.graph;
  const graphPath = options.graphPath ?? env.PHARMASOINS_GRAPH_PATH ?? DEFAULT_GRAPH_PATH;
  const getGraph = () => {
    if (!lazyGraph) lazyGraph = createPharmacyCaseGraph({ dbPath: graphPath });
    return lazyGraph;
  };
  const server = new McpServer({ name: SERVER_NAME, version: VERSION });

  server.registerTool('list_deidentified_cases', {
    description: 'List de-identified pharmacy cases from the workspace queue. Returns opaque case codes only; nominative fields are stripped and the payload is refused if any survive.',
    inputSchema: {},
  }, async () => {
    const payload = await client.request(QUEUE_PATH);
    const queue = queueShape(payload);
    const cases = sanitize(queue.cases, 'pharmacy-ai-queue.cases');
    const followUps = sanitize(queue.followUps, 'pharmacy-ai-queue.followUps');
    const missed = sanitize(queue.missedPl67Candidates, 'pharmacy-ai-queue.missedPl67Candidates');
    return json({
      ok: true,
      count: cases.length,
      cases,
      followUps,
      followUpCounts: queue.followUpCounts,
      missedPl67Candidates: missed,
      generatedAt: queue.generatedAt,
      privacy: 'Opaque codes only (PS-XXXX-XXXX / PAT-XXXXXXXX); no names, RAMQ, date of birth, phone or email.',
    });
  });

  server.registerTool('get_deidentified_case', {
    description: 'Read one de-identified case, returning the AI brief, JSON-LD case memory, metrics, workflow steps and linked opaque case codes. Never returns patient identity.',
    inputSchema: { caseCode: z.string().min(1).max(64).optional(), id: z.string().min(1).max(120).optional() },
  }, async ({ caseCode, id }) => {
    if (!caseCode && !id) throw new Error('Provide caseCode or id');
    const body = caseCode ? { caseCode } : { id };
    const payload = sanitize(await client.request(CASE_PATH, { method: 'POST', body }), 'pharmacy-case-ai');
    const workflowSteps = payload.workflowSteps && typeof payload.workflowSteps === 'object' && !Array.isArray(payload.workflowSteps)
      ? payload.workflowSteps
      : (Array.isArray(payload.workflowSteps) ? payload.workflowSteps : {});
    return json({
      ok: true,
      caseCode: payload.caseCode ?? caseCode ?? null,
      patientLinkId: payload.patientLinkId ?? null,
      status: payload.status ?? null,
      approach: payload.approach ?? null,
      urgency: payload.urgency ?? null,
      aiBrief: payload.aiBrief ?? null,
      aiBriefText: payload.aiBriefText ?? null,
      dkgJsonLd: payload.dkgJsonLd ?? null,
      metrics: payload.metrics ?? null,
      workflowSteps,
      linkedCaseCodes: Array.isArray(payload.linkedCaseCodes) ? payload.linkedCaseCodes : [],
      privacy: 'Opaque patient links only (PAT-XXXXXXXX); no names, RAMQ, date of birth, phone or email.',
    });
  });

  server.registerTool('audit_missed_pl67_claims', {
    description: 'Summarize completed or intervened consultations that lack confirmed PL-67 documentation. Returns opaque counts and case codes only; no patient identity and no claim submission.',
    inputSchema: {},
  }, async () => {
    const payload = await client.request(QUEUE_PATH);
    const queue = queueShape(payload);
    const cases = sanitize(queue.cases, 'pharmacy-ai-queue.cases');
    const missed = sanitize(queue.missedPl67Candidates, 'pharmacy-ai-queue.missedPl67Candidates');
    const completed = cases.filter((item) => COMPLETED_STATES.has(stateOf(item)) || item?.workflowSteps?.intervention === true);
    const candidates = queue.hasExplicitMissed ? missed : completed.filter((item) => !hasConfirmedPl67(item));
    return json({
      ok: true,
      completedCount: completed.length,
      confirmedPl67Count: completed.filter(hasConfirmedPl67).length,
      missedCount: candidates.length,
      missedPl67Candidates: candidates,
      generatedAt: queue.generatedAt,
      note: 'This audit is a documentation check, not a billing decision. A pharmacist verifies each act, its date and its eligibility.',
    });
  });

  server.registerTool('list_open_slots', {
    description: `Compute free appointment slots for one date in ${TIME_ZONE} from the pharmacy hours and the de-identified queue. Returns times only, never a patient identity.`,
    inputSchema: { date: z.string().regex(DATE_RE) },
  }, async ({ date }) => {
    if (!validIsoDate(date)) throw new Error('date must be a real calendar date in YYYY-MM-DD');
    const [hours, payload] = await Promise.all([client.request(HOURS_PATH), client.request(QUEUE_PATH)]);
    const rawSlot = Number(hours?.openingHours?.slotMinutes ?? hours?.slotMinutes);
    const slotMinutes = Number.isInteger(rawSlot) && rawSlot >= 5 && rawSlot <= 120 ? rawSlot : SLOT_MINUTES;
    const windows = windowsForDate(hours, date);
    const queue = queueShape(payload);
    const cases = sanitize(queue.cases, 'pharmacy-ai-queue.cases');
    const followUps = sanitize(queue.followUps, 'pharmacy-ai-queue.followUps');
    const booked = [];
    collectBookedRanges(cases, booked, slotMinutes);
    collectBookedRanges(followUps, booked, slotMinutes);
    const slots = buildSlots(date, windows, booked, slotMinutes);
    return json({
      ok: true,
      date,
      timeZone: TIME_ZONE,
      slotMinutes,
      hoursConfigured: windows.length > 0,
      bookedCount: booked.length,
      openSlots: slots.length,
      slots,
      privacy: 'Times only; no patient identity is returned.',
    });
  });

  server.registerTool('create_case_followup', {
    description: 'Schedule follow-up reminder(s) for an existing consultation case using its opaque caseCode (PS-XXXX-XXXX) or id. Zero PII is passed to or returned from this tool.',
    inputSchema: {
      caseCode: z.string().regex(/^PS-[A-Z0-9]{4}-[A-Z0-9]{4}$/).optional(),
      id: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
      firstDueOn: z.string().regex(DATE_RE),
      plannedCount: z.number().int().min(1).max(12).optional(),
      intervalDays: z.number().int().min(1).max(365).optional(),
      actType: z.enum(['suivi-clinique', 'vaccination', 'labo', 'autre']).optional(),
      urgency: z.enum(['urgent', 'non-urgent']).optional(),
      note: z.string().max(1000).optional(),
    },
  }, async ({ caseCode, id, firstDueOn, plannedCount = 1, intervalDays = 14, actType = 'suivi-clinique', urgency = 'non-urgent', note }) => {
    if (!caseCode && !id) throw new Error('Provide caseCode or id');
    if (!validIsoDate(firstDueOn)) throw new Error('firstDueOn must be a real calendar date in YYYY-MM-DD');
    if (note) assertNoOutboundPiiText({ note }, 'create_case_followup');
    const body = {
      ...(caseCode ? { caseCode } : {}),
      ...(id ? { id } : {}),
      firstDueOn,
      plannedCount,
      intervalDays,
      actType,
      urgency,
      ...(note ? { note } : {}),
    };
    const payload = sanitize(await client.request(FOLLOWUP_CREATE_PATH, { method: 'POST', body }), 'create_case_followup');
    return json({
      ok: true,
      caseCode: payload.caseCode ?? caseCode ?? null,
      caseId: payload.caseId ?? id ?? null,
      createdIds: Array.isArray(payload.createdIds) ? payload.createdIds : [],
      followUps: Array.isArray(payload.followUps) ? payload.followUps : [],
      privacy: 'Zero-PII follow-up metadata only.',
    });
  });

  server.registerTool('sync_local_case_graph', {
    description: 'Sync de-identified pharmacy cases into the local SQLite zero-PII knowledge graph for fast longitudinal & triple queries on the pharmacy PC.',
    inputSchema: { limit: z.number().int().min(1).max(100).optional() },
  }, async ({ limit = 50 } = {}) => {
    const graph = getGraph();
    const payload = await client.request(QUEUE_PATH);
    const queue = queueShape(payload);
    const cases = sanitize(queue.cases, 'pharmacy-ai-queue.cases').slice(0, limit);
    let syncedCount = 0;
    const syncedCodes = [];
    for (const item of cases) {
      const lookup = item.caseCode ? { caseCode: item.caseCode } : (item.id ? { id: item.id } : null);
      if (!lookup) continue;
      const detail = sanitize(await client.request(CASE_PATH, { method: 'POST', body: lookup }), 'pharmacy-case-ai');
      const res = graph.upsertCase({ ...detail, updatedAt: item.updatedAt ? new Date(item.updatedAt).toISOString() : undefined });
      syncedCount += 1;
      syncedCodes.push(res.caseCode);
    }
    return json({ ok: true, syncedCount, syncedCodes, stats: graph.stats(), privacy: 'Local zero-PII graph only (PS-XXXX-XXXX / PAT-XXXXXXXX).' });
  });

  server.registerTool('query_patient_graph', {
    description: 'Retrieve longitudinal de-identified visits, analytes, intents and semantic triples for one opaque patient link (PAT-XXXXXXXX) from the local SQLite knowledge graph.',
    inputSchema: { patientLinkId: z.string().regex(/^PAT-[A-Z0-9]{4,64}$/) },
  }, async ({ patientLinkId }) => json(getGraph().queryPatientGraph(patientLinkId)));

  server.registerTool('search_case_graph', {
    description: 'Search the local zero-PII pharmacy knowledge graph by FTS keywords, lab analyte, metric category (e.g. bmi:obese), PL-67 activity, urgency or workflow stage.',
    inputSchema: {
      query: z.string().max(120).optional(),
      analyte: z.string().max(64).optional(),
      pl67Activity: z.string().max(64).optional(),
      pl67Unconfirmed: z.boolean().optional(),
      urgency: z.string().max(32).optional(),
      metricCategory: z.string().max(64).optional(),
      stage: z.string().max(64).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
  }, async (input) => json(getGraph().searchCases(input ?? {})));

  server.registerTool('export_graph_jsonld', {
    description: 'Export de-identified case nodes from the local knowledge graph in DKG v10 JSON-LD format (local_only, pharm:dkgUal: null).',
    inputSchema: {
      patientLinkId: z.string().regex(/^PAT-[A-Z0-9]{4,64}$/).optional(),
      caseCode: z.string().regex(/^PS-[A-Z0-9]{4}-[A-Z0-9]{4}$/).optional(),
    },
  }, async (input) => json(getGraph().exportJsonLd(input ?? {})));

  if (evidence) {
    server.registerTool('graph_info', {
      description: 'Forward graph_info to the configured read-only clinical SWM graph. Continue only when contextGraphId is aipharmagent.',
      inputSchema: {},
    }, async () => json(await evidence.call('graph_info', {})));
    server.registerTool('search_evidence', {
      description: 'Forward search_evidence (general, non-identifying terms only) to the read-only clinical SWM graph.',
      inputSchema: {
        term: z.string().min(2).max(120), topic: z.string().min(2).max(120).optional(),
        limit: z.number().int().min(1).max(20).optional(), asOf: z.string().regex(DATE_RE).optional(),
      },
    }, async (input) => {
      assertNoOutboundPiiText(input, 'search_evidence');
      return json(await evidence.call('search_evidence', input));
    });
    server.registerTool('get_evidence', {
      description: 'Forward get_evidence to the read-only clinical SWM graph, keeping citations and the automated-versus-human verification distinction.',
      inputSchema: { id: z.string().max(500), asOf: z.string().regex(DATE_RE).optional() },
    }, async (input) => json(await evidence.call('get_evidence', input)));
    server.registerTool('search_protocols', {
      description: 'Search Pharmasoins structured clinical protocols in the pharmasoins DKG context graph (Bill 67 / PL-67, bilingual FR/EN). Zero patient data.',
      inputSchema: {
        query: z.string().max(300).optional(),
        topic: z.string().max(120).optional(),
        framework: z.string().max(60).optional(),
        category: z.string().max(80).optional(),
        limit: z.number().int().min(1).max(50).optional(),
        language: z.enum(['fr', 'en']).optional(),
      },
    }, async (input) => {
      assertNoOutboundPiiText(input, 'search_protocols');
      return json(await evidence.call('search_protocols', input));
    });
    server.registerTool('get_protocol', {
      description: 'Retrieve one complete Pharmasoins clinical protocol by identifier from the pharmasoins DKG context graph.',
      inputSchema: {
        id: z.string().min(2).max(200),
        language: z.enum(['fr', 'en']).optional(),
      },
    }, async (input) => json(await evidence.call('get_protocol', input)));
    server.registerTool('semantic_clinical_search', {
      description: 'Semantic bilingual French/English search over Pharmasoins DKG clinical protocols, Bill 67 / RAMQ billing decision trees, and reference catalog. Never accepts patient-identifying data.',
      inputSchema: {
        query: z.string().max(600).optional(),
        motifs: z.array(z.string().max(120)).max(20).optional(),
        clinicalDomain: z.string().max(120).optional(),
        category: z.string().max(120).optional(),
        medications: z.array(z.string().max(120)).max(25).optional(),
        allergies: z.array(z.string().max(120)).max(20).optional(),
        limit: z.number().int().min(1).max(20).optional(),
        includeCatalog: z.boolean().optional(),
        language: z.enum(['fr', 'en']).optional(),
      },
    }, async (input) => {
      assertNoOutboundPiiText(input, 'semantic_clinical_search');
      return json(await evidence.call('semantic_clinical_search', input));
    });
    server.registerTool('list_decision_trees', {
      description: 'List Bill 67 / RAMQ billing decision trees in the pharmasoins DKG context graph. Zero patient data.',
      inputSchema: {
        limit: z.number().int().min(1).max(50).optional(),
        offset: z.number().int().min(0).max(5000).optional(),
        language: z.enum(['fr', 'en']).optional(),
      },
    }, async (input) => {
      assertNoOutboundPiiText(input, 'list_decision_trees');
      return json(await evidence.call('list_decision_trees', input));
    });
    server.registerTool('get_decision_tree', {
      description: 'Retrieve one Bill 67 / RAMQ billing decision tree by identifier from the pharmasoins DKG context graph.',
      inputSchema: {
        id: z.string().min(2).max(200),
        language: z.enum(['fr', 'en']).optional(),
      },
    }, async (input) => {
      assertNoOutboundPiiText(input, 'get_decision_tree');
      return json(await evidence.call('get_decision_tree', input));
    });
  }

  const originalClose = server.close.bind(server);
  server.close = async () => {
    try { await originalClose(); } finally {
      if (ownedGraph && lazyGraph) {
        try { lazyGraph.close(); } catch { /* ignore */ }
        lazyGraph = null;
      }
    }
  };

  return server;
}

async function main() {
  const httpMode = process.argv.includes('--http');
  if (!httpMode) {
    const server = createPharmacyMcpServer();
    await server.connect(new StdioServerTransport());
    console.error(`${SERVER_NAME} ${VERSION}: stdio ready (zero-PII bridge)`);
    return;
  }
  const port = Number(process.env.PHARMASOINS_MCP_HTTP_PORT || 8796);
  const host = process.env.PHARMASOINS_MCP_HTTP_HOST || '127.0.0.1';
  const httpServer = http.createServer(async (request, response) => {
    if (!String(request.url || '').startsWith('/mcp')) {
      return response.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not-found"}');
    }
    const server = createPharmacyMcpServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    response.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(request, response);
    } catch (error) {
      if (!response.headersSent) {
        response.writeHead(500, { 'content-type': 'application/json' })
          .end(JSON.stringify({ error: error.message || 'mcp failed' }));
      }
    }
  });
  httpServer.listen(port, host, () => console.error(`${SERVER_NAME} ${VERSION}: HTTP ready at http://${host}:${port}/mcp`));
}

// Windows-safe entry guard: importing this module in a test must not start a transport.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error('pharmacy-mcp failed:', error.message);
    process.exit(1);
  });
}
