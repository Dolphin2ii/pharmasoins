import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCallbackIcs, googleCalendarUrl } from '../clinical/shared/ics.mjs';

const WINDOW = {
  startsAt: '2026-11-16T15:00:00.000Z',
  endsAt: '2026-11-16T15:30:00.000Z',
  pharmacyName: 'Pharmacie fictive',
  pharmacyPhone: '(514) 555-0100',
};

test('the calendar file is UTC, escaped, folded and free of clinical data', () => {
  const ics = buildCallbackIcs({
    ...WINDOW, uid: 'callback-test@aipharmagent',
    summary: 'Rappel — Pharmacie fictive; test, avec \\ caractères',
    now: new Date('2026-11-16T12:00:00.000Z'),
  });
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.match(ics, /\r\nDTSTART:20261116T150000Z\r\n/);
  assert.match(ics, /\r\nDTEND:20261116T153000Z\r\n/);
  assert.match(ics, /SUMMARY:Rappel — Pharmacie fictive\\; test\\, avec \\\\ caractères/);
  assert.match(ics, /\r\nEND:VCALENDAR\r\n$/);
  // No answers, no name, no token by default.
  assert.equal(ics.includes('Patient'), false);
  assert.equal(ics.includes('#t='), false);
  assert.doesNotMatch(ics.replace(/\r\n /g, ''), /30 minutes|heure exacte/i);
  for (const line of ics.split('\r\n')) {
    if (Buffer.byteLength(line, 'utf8') > 75) {
      assert.ok(line.startsWith(' '), 'every over-long line is a folded continuation');
    }
  }
});

test('the tracking link is included only when explicitly requested', () => {
  const withLink = buildCallbackIcs({ ...WINDOW, trackingUrl: 'https://aipharmagent.com/formulaire#t=pharmacie:secret' });
  assert.match(withLink.replace(/\r\n /g, ''), /Suivi de la demande : https:\/\/aipharmagent\.com\/formulaire#t=pharmacie:secret/);
  const without = buildCallbackIcs(WINDOW);
  assert.equal(without.includes('#t='), false);
});

test('Google Calendar links carry the same window and no clinical detail', () => {
  const url = new URL(googleCalendarUrl({ ...WINDOW, summary: 'Rappel — Pharmacie fictive' }));
  assert.equal(url.origin, 'https://calendar.google.com');
  assert.equal(url.searchParams.get('dates'), '20261116T150000Z/20261116T153000Z');
  assert.match(url.searchParams.get('text'), /Rappel/);
  assert.equal(url.searchParams.get('details').includes('Patient'), false);
  assert.doesNotMatch(url.searchParams.get('details'), /30 minutes|heure exacte/i);
});

test('an invalid or inverted window is refused', () => {
  assert.throws(() => buildCallbackIcs({ ...WINDOW, startsAt: WINDOW.endsAt, endsAt: WINDOW.startsAt }), /ics-window-invalid/);
  assert.throws(() => googleCalendarUrl({ ...WINDOW, endsAt: WINDOW.endsAt, startsAt: 'not-a-date' }), /ics-window-invalid/);
});
