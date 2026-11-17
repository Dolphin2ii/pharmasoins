// Calendar export for one confirmed callback window. UTC instants avoid every local-time/DST mistake;
// text is escaped and folded per RFC 5545. The event carries a generic title, the pharmacy name and
// its telephone number only. A tracking link is included only on explicit opt-in. The exported file
// is static: a later reschedule does not update it, and the UI says so.
const enc = new TextEncoder();

function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

function fold(line) {
  const chunks = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const size = enc.encode(char).length;
    if (bytes + size > 74) {
      chunks.push(current);
      current = char;
      bytes = size;
    } else {
      current += char;
      bytes += size;
    }
  }
  chunks.push(current);
  return chunks.join('\r\n ');
}

function utc(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T`
    + `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

export function buildCallbackIcs({ uid, startsAt, endsAt, summary, pharmacyName, pharmacyPhone, trackingUrl = null, now = new Date() }) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    throw new Error('ics-window-invalid');
  }
  const description = [
    'Rappel planifié par la pharmacie. Fenêtre de 30 minutes; l’heure exacte n’est pas garantie.',
    trackingUrl ? `Suivi de la demande : ${trackingUrl}` : null,
  ].filter(Boolean).join('\n');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AI PharmAgent//Callback//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${escapeText(uid || `callback-${start.getTime()}@aipharmagent.local`)}`,
    `DTSTAMP:${utc(now)}`,
    `DTSTART:${utc(start)}`,
    `DTEND:${utc(end)}`,
    `SUMMARY:${escapeText(summary || `Rappel — ${pharmacyName || 'pharmacie'}`)}`,
    `DESCRIPTION:${escapeText(description)}`,
    `LOCATION:${escapeText(`${pharmacyName || 'Pharmacie'} — ${pharmacyPhone || ''}`)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

export function googleCalendarUrl({ startsAt, endsAt, summary, pharmacyName, pharmacyPhone, trackingUrl = null }) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) {
    throw new Error('ics-window-invalid');
  }
  const dates = `${utc(start)}/${utc(end)}`;
  const details = [
    'Rappel planifié par la pharmacie. Fenêtre de 30 minutes.',
    trackingUrl ? `Suivi : ${trackingUrl}` : null,
  ].filter(Boolean).join('\n');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: summary || `Rappel — ${pharmacyName || 'pharmacie'}`,
    dates,
    details,
    location: `${pharmacyName || 'Pharmacie'} — ${pharmacyPhone || ''}`,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
