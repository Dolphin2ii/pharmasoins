// Pure Horaire calendar, ISO date math, and duration formatting helpers for /tableau.
import { TORONTO } from './tableau-constants.js?v=20261228-w3';

const pad2 = (n) => String(n).padStart(2, '0');
const isIsoDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s ?? ''));

function torontoDayKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TORONTO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

export function addIsoDays(dateStr, days) {
  const base = isIsoDay(dateStr) ? dateStr : torontoDayKey(new Date());
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + Number(days || 0), 12, 0, 0));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function addIsoMonths(isoDay, delta) {
  const base = isIsoDay(isoDay) ? isoDay : torontoDayKey(new Date());
  const [y, m, d] = base.split('-').map(Number);
  const target = new Date(y, (m - 1) + delta, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const clamped = Math.min(d || 1, lastDay);
  return `${target.getFullYear()}-${pad2(target.getMonth() + 1)}-${pad2(clamped)}`;
}

export function weekStartMonday(isoDay) {
  const base = isIsoDay(isoDay) ? isoDay : torontoDayKey(new Date());
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  const offset = (dt.getDay() + 6) % 7;
  return addIsoDays(base, -offset);
}

export function monthGridInfo(year, month) {
  const leading = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const totalCells = Math.ceil((leading + daysInMonth) / 7) * 7;
  const firstOfMonth = `${year}-${pad2(month + 1)}-01`;
  const cells = [];
  for (let i = 0; i < totalCells; i += 1) {
    const dayIso = addIsoDays(firstOfMonth, i - leading);
    const inMonth = dayIso.startsWith(`${year}-${pad2(month + 1)}-`);
    cells.push({ dayIso, dayNum: Number(dayIso.slice(8, 10)), inMonth });
  }
  return { startIso: cells[0].dayIso, endIso: cells[cells.length - 1].dayIso, cells };
}

export function formatMonthHeading(year, month, en) {
  try {
    const raw = new Intl.DateTimeFormat(en ? 'en-CA' : 'fr-CA', { month: 'long', year: 'numeric' }).format(new Date(year, month, 15));
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  } catch {
    return `${year}-${pad2(month + 1)}`;
  }
}

export function formatWeekHeading(startIso, endIso, en) {
  try {
    const loc = en ? 'en-CA' : 'fr-CA';
    const dStart = new Date(`${startIso}T12:00:00`);
    const dEnd = new Date(`${endIso}T12:00:00`);
    const shortFmt = new Intl.DateTimeFormat(loc, { timeZone: TORONTO, month: 'short', day: 'numeric' });
    const endFmt = new Intl.DateTimeFormat(loc, { timeZone: TORONTO, month: 'short', day: 'numeric', year: 'numeric' });
    return `${shortFmt.format(dStart)} – ${endFmt.format(dEnd)}`;
  } catch {
    return `${startIso} – ${endIso}`;
  }
}

export function formatStatsDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const minutes = Math.round(ms / 60000);
  if (!Number.isFinite(minutes)) return '—';
  return `${Math.max(0, minutes)} min`;
}
