// Pure date, calendar, search, and filtering utilities for the Team Agenda ("Agenda d'équipe") view.
// Zero DOM dependencies so every helper is deterministically unit-testable in Node.

export const AGENDA_SHIFT_ORDER = Object.freeze({
  am: 0,
  pm: 1,
  evening: 2,
  '': 3,
});

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function foldSearch(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function isValidIsoDate(value) {
  if (typeof value !== 'string') return false;
  const m = ISO_DATE_RE.exec(value.trim());
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(year, month - 1, day);
  return probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === day;
}

export function localIsoDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseIsoDateLocal(iso) {
  if (!isValidIsoDate(iso)) return null;
  const [, y, m, d] = ISO_DATE_RE.exec(iso.trim());
  return new Date(Number(y), Number(m) - 1, Number(d), 12, 0, 0, 0);
}

export function shiftIsoDate(iso, deltaDays) {
  const d = parseIsoDateLocal(iso);
  if (!d) return '';
  d.setDate(d.getDate() + Number(deltaDays || 0));
  return localIsoDate(d);
}

// Monday-first week start (matches Horaire #month-calendar: LUN MAR MER JEU VEN SAM DIM).
export function startOfWeekIso(iso) {
  const d = parseIsoDateLocal(iso);
  if (!d) return '';
  const monOffset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - monOffset);
  return localIsoDate(d);
}

export function buildWeekDays(anchorIso) {
  const start = startOfWeekIso(anchorIso);
  if (!start) return [];
  const days = [];
  for (let i = 0; i < 7; i += 1) {
    days.push(shiftIsoDate(start, i));
  }
  return days;
}

export function buildMonthCalendarCells(year, monthIndex) {
  const first = new Date(year, monthIndex, 1, 12, 0, 0, 0);
  const startOffset = (first.getDay() + 6) % 7; // Monday = 0 .. Sunday = 6
  const daysInMonth = new Date(year, monthIndex + 1, 0, 12, 0, 0, 0).getDate();
  const totalCells = startOffset + daysInMonth > 35 ? 42 : 35;
  const cells = [];
  for (let i = 0; i < totalCells; i += 1) {
    const d = new Date(year, monthIndex, 1 - startOffset + i, 12, 0, 0, 0);
    cells.push({
      iso: localIsoDate(d),
      day: d.getDate(),
      inMonth: d.getMonth() === monthIndex,
      weekday: d.getDay(),
    });
  }
  return cells;
}

export function isAgendaItemDone(msg) {
  return Boolean(msg?.isTask && msg?.taskStatus === 'done');
}

export function summarizeAgendaByDate(messages = [], { archivedTabIds = new Set(), todayIso = '' } = {}) {
  const today = isValidIsoDate(todayIso) ? todayIso : localIsoDate();
  const byDate = new Map();
  const overdue = [];
  let todayOpen = 0;
  let overdueCount = 0;

  for (const msg of Array.isArray(messages) ? messages : []) {
    if (!msg || !isValidIsoDate(msg.dueDate)) continue;
    if (archivedTabIds?.has?.(msg.tabId)) continue;
    const due = msg.dueDate;
    const done = isAgendaItemDone(msg);
    let bucket = byDate.get(due);
    if (!bucket) {
      bucket = {
        total: 0,
        open: 0,
        urgent: 0,
        done: 0,
        overdue: 0,
        roles: { pharmacist: 0, atp: 0, comptoir: 0 },
      };
      byDate.set(due, bucket);
    }
    bucket.total += 1;
    if (done) {
      bucket.done += 1;
    } else {
      bucket.open += 1;
      if (msg.urgent) bucket.urgent += 1;
      const role = msg.assigneeRole === 'pharmacist' || msg.assigneeRole === 'atp' ? msg.assigneeRole : 'comptoir';
      bucket.roles[role] += 1;
      if (due === today) {
        todayOpen += 1;
      } else if (due < today) {
        bucket.overdue += 1;
        overdueCount += 1;
        overdue.push(msg);
      }
    }
  }

  overdue.sort((a, b) => (
    String(a.dueDate).localeCompare(String(b.dueDate))
    || (Number(Boolean(b.urgent)) - Number(Boolean(a.urgent)))
    || ((AGENDA_SHIFT_ORDER[a.shiftSlot || ''] ?? 3) - (AGENDA_SHIFT_ORDER[b.shiftSlot || ''] ?? 3))
    || ((Number(a.createdAt) || 0) - (Number(b.createdAt) || 0))
  ));

  return {
    byDate,
    overdue,
    todayOpen,
    overdueCount,
    todayIso: today,
  };
}

export function sortAgendaItems(items = [], { chronological = false } = {}) {
  return [...items].sort((a, b) => {
    if (chronological) {
      const dateCmp = String(a.dueDate || '').localeCompare(String(b.dueDate || ''));
      if (dateCmp !== 0) return dateCmp;
    }
    const aDone = Number(isAgendaItemDone(a));
    const bDone = Number(isAgendaItemDone(b));
    if (aDone !== bDone) return aDone - bDone;
    const aUrg = Number(Boolean(a.urgent));
    const bUrg = Number(Boolean(b.urgent));
    if (aUrg !== bUrg) return bUrg - aUrg;
    const aSlot = AGENDA_SHIFT_ORDER[a.shiftSlot || ''] ?? 3;
    const bSlot = AGENDA_SHIFT_ORDER[b.shiftSlot || ''] ?? 3;
    if (aSlot !== bSlot) return aSlot - bSlot;
    return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
  });
}

export function matchesAgendaQuery(msg, rawQuery) {
  const q = foldSearch(rawQuery);
  if (!q) return true;
  const linkHay = Array.isArray(msg?.links)
    ? msg.links.map((l) => `${l?.label || ''} ${l?.meta || ''} ${l?.recordId || ''}`).join(' ')
    : '';
  const hay = foldSearch([
    msg?.text,
    msg?.senderName,
    msg?.taskCompletedBy,
    msg?.dueDate,
    msg?.assigneeRole,
    linkHay,
  ].filter(Boolean).join(' '));
  return q.split(/\s+/).every((tok) => !tok || hay.includes(tok));
}

export function filterAgendaItems(messages = [], {
  dateIso = '',
  dateSet = null,
  archivedTabIds = new Set(),
  roleFilter = 'all',
  statusFilter = 'open',
  query = '',
  chronological = false,
} = {}) {
  const out = [];
  for (const msg of Array.isArray(messages) ? messages : []) {
    if (!msg || !isValidIsoDate(msg.dueDate)) continue;
    if (archivedTabIds?.has?.(msg.tabId)) continue;
    if (dateIso && msg.dueDate !== dateIso) continue;
    if (dateSet && !dateSet.has(msg.dueDate)) continue;
    if (roleFilter === 'urgent') {
      if (!msg.urgent) continue;
    } else if (roleFilter && roleFilter !== 'all') {
      if ((msg.assigneeRole || 'comptoir') !== roleFilter) continue;
    }
    const done = isAgendaItemDone(msg);
    if (statusFilter === 'open' && done) continue;
    if (statusFilter === 'done' && !done) continue;
    if (query && !matchesAgendaQuery(msg, query)) continue;
    out.push(msg);
  }
  return sortAgendaItems(out, { chronological: chronological || (!dateIso && !dateSet) });
}

export function formatAgendaDateHeading(isoDate, { todayIso = '', en = false } = {}) {
  const d = parseIsoDateLocal(isoDate);
  if (!d) return { label: isoDate || '', relative: '' };
  const locale = en ? 'en-CA' : 'fr-CA';
  let label = isoDate;
  try {
    label = d.toLocaleDateString(locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    if (label) label = label.charAt(0).toUpperCase() + label.slice(1);
  } catch { /* fallback to isoDate */ }

  const today = isValidIsoDate(todayIso) ? todayIso : localIsoDate();
  let relative = '';
  if (isoDate === today) relative = en ? 'Today' : 'Aujourd’hui';
  else if (isoDate === shiftIsoDate(today, 1)) relative = en ? 'Tomorrow' : 'Demain';
  else if (isoDate === shiftIsoDate(today, -1)) relative = en ? 'Yesterday' : 'Hier';
  else if (isoDate < today) relative = en ? 'Overdue' : 'En retard';

  return { label, relative };
}

export function formatShortAgendaDate(isoDate, en = false) {
  const d = parseIsoDateLocal(isoDate);
  if (!d) return isoDate || '';
  try {
    return d.toLocaleDateString(en ? 'en-CA' : 'fr-CA', { month: 'short', day: 'numeric' });
  } catch {
    return isoDate;
  }
}

export function formatMonthTitle(year, monthIndex, en = false) {
  const d = new Date(year, monthIndex, 1, 12, 0, 0, 0);
  try {
    const raw = d.toLocaleDateString(en ? 'en-CA' : 'fr-CA', { month: 'long', year: 'numeric' });
    return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  } catch {
    return `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  }
}

export function formatCreatedStamp(ts, en = false) {
  if (!ts) return '';
  try {
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '';
    const loc = en ? 'en-CA' : 'fr-CA';
    const day = d.toLocaleDateString(loc, { month: 'short', day: 'numeric' });
    const time = d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
    return `${day} · ${time}`;
  } catch {
    return '';
  }
}
