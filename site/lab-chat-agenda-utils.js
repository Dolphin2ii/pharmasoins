// Pure date, calendar, and filtering utilities for the Clavardage team agenda view.
// Zero DOM dependencies so every helper is deterministically unit-testable in Node.

export const AGENDA_SHIFT_ORDER = Object.freeze({
  am: 0,
  pm: 1,
  evening: 2,
  '': 3,
});

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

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

export function startOfWeekIso(iso) {
  const d = parseIsoDateLocal(iso);
  if (!d) return '';
  const dayOfWeek = d.getDay(); // 0 = Sunday (standard Quebec calendar week)
  d.setDate(d.getDate() - dayOfWeek);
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
  const startOffset = first.getDay();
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
      bucket = { total: 0, open: 0, urgent: 0, done: 0 };
      byDate.set(due, bucket);
    }
    bucket.total += 1;
    if (done) {
      bucket.done += 1;
    } else {
      bucket.open += 1;
      if (msg.urgent) bucket.urgent += 1;
      if (due === today) todayOpen += 1;
      else if (due < today) {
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

export function sortAgendaItems(items = []) {
  return [...items].sort((a, b) => {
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

export function filterAgendaItems(messages = [], {
  dateIso = '',
  archivedTabIds = new Set(),
  roleFilter = 'all',
  statusFilter = 'open',
} = {}) {
  const out = [];
  for (const msg of Array.isArray(messages) ? messages : []) {
    if (!msg || !isValidIsoDate(msg.dueDate)) continue;
    if (archivedTabIds?.has?.(msg.tabId)) continue;
    if (dateIso && msg.dueDate !== dateIso) continue;
    if (roleFilter && roleFilter !== 'all' && (msg.assigneeRole || 'comptoir') !== roleFilter) continue;
    const done = isAgendaItemDone(msg);
    if (statusFilter === 'open' && done) continue;
    if (statusFilter === 'done' && !done) continue;
    out.push(msg);
  }
  return sortAgendaItems(out);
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
  else if (isoDate < today) relative = en ? 'Past date' : 'Date passée';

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
