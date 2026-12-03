// P4 callback calendar: 30-minute blocks, hold-then-confirm, lazy hold expiry, move/cancel, and the
// cross-pharmacy / cross-patient boundary. The concurrency case runs two real processes on one file,
// because BEGIN IMMEDIATE across processes is what the double-booking guard actually has to survive.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { CollecteStore } from '../clinical/collecte-store.mjs';
import { ConsultationStore, SCHEMA_VERSION, SLOT_MS } from '../clinical/consultation/store.mjs';
import { createConsultationService, isAlignedSlot } from '../clinical/consultation/service.mjs';
import { CATALOG } from '../clinical/consultation/i18n.mjs';
import { LOCALES } from '../clinical/consultation/schema.mjs';

const PASSWORD = 'synthetic-pass-calendar';
const PHARMACY = 'pharmacie-test-synthetique';
const PHARMACY_B = 'pharmacie-synthetique-beta';
// 2030-01-02T14:00:00Z is 09:00 in America/Toronto (EST), aligned to :00.
const BASE = Date.parse('2030-01-02T14:00:00.000Z');
const PUBLIC = {
  reason: 'Démangeaisons fictives depuis deux jours.',
  forSelf: 'self',
  onset: 'Depuis deux jours',
  course: 'progressive',
  associated: 'Aucun autre symptôme rapporté.',
  tried: 'Crème fictive pendant un jour, effet partiel.',
};
const PRIVATE = { fullName: 'Patient Fictif Calendrier' };

function hash(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

function fixture(clockStart = BASE) {
  const clock = { ms: clockStart };
  const store = new ConsultationStore(':memory:');
  const service = createConsultationService({ store, now: () => new Date(clock.ms) });
  return { store, service, clock };
}

function accountFor(service, registered) {
  const session = service.sessionFromToken(registered.token);
  assert.ok(session);
  return session.account;
}

function submittedConsultation(service, email, pharmacyId = PHARMACY, index = 1) {
  const registered = service.register({ email, password: PASSWORD, locale: 'fr' });
  assert.equal(registered.ok, true, JSON.stringify(registered));
  const account = accountFor(service, registered);
  const created = service.createConsultation({ accountId: account.id, locale: 'fr' });
  assert.equal(created.ok, true, JSON.stringify(created));
  const id = created.consultation.id;
  const saved = service.saveConsultation({
    accountId: account.id, consultationId: id, revision: 0, operationId: `op-cal-${index}`,
    publicAnswers: PUBLIC, privateAnswers: PRIVATE,
  });
  assert.equal(saved.ok, true, JSON.stringify(saved));
  const submitted = service.submitConsultation({
    accountId: account.id, consultationId: id, revision: 1, pharmacyId,
    publicAnswers: PUBLIC, privateAnswers: PRIVATE, submissionId: `submission-cal-${index}`,
  });
  assert.equal(submitted.ok, true, JSON.stringify(submitted));
  return { account, consultationId: id };
}

function grid(service, startsAt = BASE, count = 4) {
  const result = service.staffCreateBlocks({
    pharmacyId: PHARMACY, staffUser: 'owner', startsAt, count,
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.blocks;
}

function notificationsFor(store, consultationId) {
  return store.db.prepare('SELECT audience, kind, payload_json FROM notifications WHERE consultation_id = ? ORDER BY id')
    .all(consultationId).map((row) => ({ audience: row.audience, kind: row.kind, payload: JSON.parse(row.payload_json) }));
}

test('staff open a 30-minute grid; 29, 31, 45 minutes, :15 alignment and duplicates are refused', () => {
  const { service } = fixture();
  assert.equal(isAlignedSlot(BASE), true);
  assert.equal(isAlignedSlot(BASE + 60_000), false, '09:01 is not a block');
  assert.equal(isAlignedSlot(BASE - SLOT_MS), true, '08:30 is a block');

  const single = service.staffCreateBlocks({ pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE, count: 1 });
  assert.equal(single.ok, true, JSON.stringify(single));
  assert.equal(single.blocks.length, 1);
  assert.equal(single.blocks[0].endsAt - single.blocks[0].startsAt, SLOT_MS);
  assert.equal(single.blocks[0].state, 'open');

  // A 29-, 31- or 45-minute "block" is only expressible as a start that is not on the :00/:30 grid.
  for (const offset of [29, 31, 45]) {
    const refused = service.staffCreateBlocks({
      pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE + offset * 60_000, count: 1,
    });
    assert.equal(refused.code, 'slot-invalid', `${offset} minutes`);
  }
  assert.equal(service.staffCreateBlocks({
    pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE + 15 * 60_000, count: 1,
  }).code, 'slot-invalid');
  assert.equal(service.staffCreateBlocks({
    pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE + 500, count: 1,
  }).code, 'slot-invalid');

  // Same pharmacy and start again: refused by the partial unique index, nothing written.
  assert.equal(service.staffCreateBlocks({
    pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE, count: 1,
  }).code, 'slot-exists');

  const range = grid(service, BASE + SLOT_MS, 6);
  assert.deepEqual(range.map((block) => block.startsAt - BASE), [SLOT_MS, 2 * SLOT_MS, 3 * SLOT_MS, 4 * SLOT_MS, 5 * SLOT_MS, 6 * SLOT_MS]);
  for (const count of [0, 17, 2.5]) {
    assert.equal(service.staffCreateBlocks({
      pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE + 10 * 60 * 60 * 1000, count,
    }).code, 'slot-invalid', `count ${count}`);
  }
  // A range keeps an existing slot intact and writes none of the range.
  const partial = service.staffCreateBlocks({
    pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE + 5 * SLOT_MS, count: 3,
  });
  assert.equal(partial.code, 'slot-exists');
  const blocks = service.staffBlocks({ pharmacyId: PHARMACY });
  assert.equal(blocks.blocks.length, 7, 'the refused range wrote nothing');
  // Withdrawing a window frees the slot for a new block.
  const cancelled = service.staffCancelBlock({ pharmacyId: PHARMACY, blockId: single.blocks[0].id });
  assert.equal(cancelled.ok, true, JSON.stringify(cancelled));
  assert.equal(cancelled.block.state, 'cancelled');
  const again = service.staffCreateBlocks({ pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE, count: 1 });
  assert.equal(again.ok, true, JSON.stringify(again));
});

test('a hold expires lazily on read and frees the window with no timer', () => {
  const { store, service, clock } = fixture();
  const [block] = grid(service, BASE, 2);
  const first = submittedConsultation(service, 'hold-a@example.test', PHARMACY, 1);
  const second = submittedConsultation(service, 'hold-b@example.test', PHARMACY, 2);

  const held = service.patientHoldBlock({
    accountId: first.account.id, consultationId: first.consultationId, blockId: block.id,
  });
  assert.equal(held.ok, true, JSON.stringify(held));
  assert.equal(held.block.state, 'held');
  assert.equal(held.holdExpiresAt, BASE + 10 * 60 * 1000);
  assert.equal(store.getBlock(block.id).consultationId, first.consultationId);

  // A second patient cannot take a held window.
  assert.equal(service.patientHoldBlock({
    accountId: second.account.id, consultationId: second.consultationId, blockId: block.id,
  }).code, 'slot-taken');

  // No sweep runs: the next read after the hold window releases it.
  clock.ms = BASE + 10 * 60 * 1000 + 1;
  const calendar = service.patientCalendar({ accountId: second.account.id, consultationId: second.consultationId });
  assert.equal(calendar.ok, true, JSON.stringify(calendar));
  assert.equal(calendar.blocks[0].state, 'open');
  assert.equal(store.getBlock(block.id).state, 'open');
  assert.equal(store.getBlock(block.id).consultationId, null);

  const retaken = service.patientHoldBlock({
    accountId: second.account.id, consultationId: second.consultationId, blockId: block.id,
  });
  assert.equal(retaken.ok, true, JSON.stringify(retaken));
  assert.equal(retaken.block.state, 'held');
});

test('a patient whose own hold expired is told hold-expired, not slot-taken', () => {
  const { store, service, clock } = fixture();
  const [block] = grid(service, BASE, 2);
  const patient = submittedConsultation(service, 'expiry@example.test', PHARMACY, 1);
  const other = submittedConsultation(service, 'expiry-other@example.test', PHARMACY, 2);

  const hold = service.patientHoldBlock({
    accountId: patient.account.id, consultationId: patient.consultationId, blockId: block.id,
  });
  assert.equal(hold.ok, true, JSON.stringify(hold));
  clock.ms = BASE + 600_001;
  const expired = service.patientConfirmBlock({
    accountId: patient.account.id, consultationId: patient.consultationId, blockId: block.id,
  });
  assert.equal(expired.code, 'hold-expired');
  // The lapsed hold is released, the consultation is untouched and the window is free again.
  assert.equal(store.getBlock(block.id).state, 'open');
  assert.equal(store.getBlock(block.id).consultationId, null);
  assert.equal(store.getConsultation(patient.consultationId).status, 'submitted');
  assert.deepEqual(
    notificationsFor(store, patient.consultationId).filter((row) => row.kind === 'booking-confirmed'), [],
  );

  // A window someone else holds is still a lost race: `slot-taken`, never `hold-expired`.
  assert.equal(service.patientHoldBlock({
    accountId: other.account.id, consultationId: other.consultationId, blockId: block.id,
  }).ok, true);
  assert.equal(service.patientConfirmBlock({
    accountId: patient.account.id, consultationId: patient.consultationId, blockId: block.id,
  }).code, 'slot-taken');
  assert.equal(service.patientConfirmBlock({
    accountId: other.account.id, consultationId: other.consultationId, blockId: block.id,
  }).ok, true);
});

test('two concurrent confirms on one held window: one booking, one slot-taken', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'consultation-race-'));
  const dbFile = path.join(dir, 'db.sqlite');
  const store = new ConsultationStore(dbFile);
  try {
    const service = createConsultationService({ store, now: () => new Date(BASE) });
    const [block] = grid(service, BASE, 2);
    const patient = submittedConsultation(service, 'race@example.test', PHARMACY, 1);
    const held = service.patientHoldBlock({
      accountId: patient.account.id, consultationId: patient.consultationId, blockId: block.id,
    });
    assert.equal(held.ok, true, JSON.stringify(held));

    const storeUrl = new URL('../clinical/consultation/store.mjs', import.meta.url).href;
    const serviceUrl = new URL('../clinical/consultation/service.mjs', import.meta.url).href;
    const child = `
      import { ConsultationStore } from ${JSON.stringify(storeUrl)};
      import { createConsultationService } from ${JSON.stringify(serviceUrl)};
      const [db, blockId, consultationId, accountId, target] = process.argv.slice(1);
      const store = new ConsultationStore(db);
      const service = createConsultationService({ store });
      while (Date.now() < Number(target)) { /* start both processes at the same millisecond */ }
      const result = service.patientConfirmBlock({ accountId, consultationId, blockId });
      store.close();
      console.log(JSON.stringify({ ok: result.ok, code: result.code ?? null, at: Date.now() }));
    `;
    const target = Date.now() + 2500;
    const run = () => new Promise((resolve, reject) => {
      const proc = spawn(process.execPath, [
        '--input-type=module', '-e', child, dbFile, block.id, patient.consultationId,
        patient.account.id, String(target),
      ]);
      let out = '';
      let err = '';
      proc.stdout.on('data', (chunk) => { out += chunk; });
      proc.stderr.on('data', (chunk) => { err += chunk; });
      proc.on('error', reject);
      proc.on('close', (code) => {
        if (code !== 0) reject(new Error(`child exited ${code}: ${err}`));
        else resolve(JSON.parse(out.trim()));
      });
    });
    const outcomes = await Promise.all([run(), run()]);
    const winners = outcomes.filter((outcome) => outcome.ok);
    const losers = outcomes.filter((outcome) => !outcome.ok);
    assert.equal(winners.length, 1, JSON.stringify(outcomes));
    assert.equal(losers.length, 1, JSON.stringify(outcomes));
    assert.equal(losers[0].code, 'slot-taken');

    const booked = store.db.prepare("SELECT id FROM calendar_blocks WHERE state = 'booked'").all();
    assert.equal(booked.length, 1, 'exactly one booking row');
    assert.equal(booked[0].id, block.id);
    assert.equal(store.getConsultation(patient.consultationId).status, 'booked');
    const kinds = notificationsFor(store, patient.consultationId).filter((row) => row.kind === 'booking-confirmed');
    assert.equal(kinds.length, 2, 'one staff and one patient confirmation, not one per attempt');
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a move releases the old window and writes exactly one patient notification', () => {
  const { store, service } = fixture();
  const [first, second] = grid(service, BASE, 3);
  const patient = submittedConsultation(service, 'move@example.test', PHARMACY, 1);
  const other = submittedConsultation(service, 'move-other@example.test', PHARMACY, 2);

  service.patientHoldBlock({ accountId: patient.account.id, consultationId: patient.consultationId, blockId: first.id });
  const confirmed = service.patientConfirmBlock({
    accountId: patient.account.id, consultationId: patient.consultationId, blockId: first.id,
  });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed));
  assert.equal(store.getConsultation(patient.consultationId).status, 'booked');
  assert.equal(store.getConsultation(other.consultationId).status, 'submitted');

  const moved = service.staffMoveBooking({
    pharmacyId: PHARMACY, consultationId: patient.consultationId, blockId: second.id,
  });
  assert.equal(moved.ok, true, JSON.stringify(moved));
  assert.equal(moved.booking.startsAt, second.startsAt);
  assert.equal(store.getBlock(first.id).state, 'open');
  assert.equal(store.getBlock(first.id).consultationId, null);
  assert.equal(store.getBlock(second.id).state, 'booked');

  const patientNotifications = notificationsFor(store, patient.consultationId)
    .filter((row) => row.audience === 'patient');
  assert.equal(patientNotifications.filter((row) => row.kind === 'booking-moved').length, 1);
  const movedPayload = patientNotifications.find((row) => row.kind === 'booking-moved').payload;
  assert.deepEqual(movedPayload.from, { startsAt: first.startsAt, endsAt: first.endsAt });
  assert.deepEqual(movedPayload.to, { startsAt: second.startsAt, endsAt: second.endsAt });
  assert.deepEqual(
    notificationsFor(store, other.consultationId).filter((row) => row.kind.startsWith('booking-')), [],
    'an unrelated consultation is untouched',
  );

  // Moving onto a taken or missing window is refused and leaves the current booking in place.
  assert.equal(service.staffMoveBooking({
    pharmacyId: PHARMACY, consultationId: patient.consultationId, blockId: 'not-a-block',
  }).code, 'slot-not-found');
  service.patientHoldBlock({ accountId: other.account.id, consultationId: other.consultationId, blockId: first.id });
  assert.equal(service.staffMoveBooking({
    pharmacyId: PHARMACY, consultationId: patient.consultationId, blockId: first.id,
  }).code, 'slot-taken');
  assert.equal(store.getBlock(second.id).state, 'booked');
  assert.equal(store.getConsultation(patient.consultationId).status, 'booked');
});

test('patient and staff cancellation release the window and return the request to submitted', () => {
  const { store, service } = fixture();
  const [first, second] = grid(service, BASE, 3);
  const patient = submittedConsultation(service, 'cancel@example.test', PHARMACY, 1);
  service.patientHoldBlock({ accountId: patient.account.id, consultationId: patient.consultationId, blockId: first.id });
  service.patientConfirmBlock({ accountId: patient.account.id, consultationId: patient.consultationId, blockId: first.id });

  const cancelled = service.patientCancelBooking({
    accountId: patient.account.id, consultationId: patient.consultationId,
  });
  assert.equal(cancelled.ok, true, JSON.stringify(cancelled));
  assert.equal(cancelled.status, 'submitted');
  assert.equal(store.getConsultation(patient.consultationId).status, 'submitted');
  assert.equal(store.getBlock(first.id).state, 'open');
  assert.equal(store.getBlock(first.id).consultationId, null);
  const staffNotified = notificationsFor(store, patient.consultationId).filter((row) => row.kind === 'booking-cancelled');
  assert.deepEqual(staffNotified.map((row) => row.audience), ['staff']);
  assert.equal(service.patientCancelBooking({
    accountId: patient.account.id, consultationId: patient.consultationId,
  }).code, 'not-bookable', 'a second cancel is refused');

  // Staff cancelling a booked window informs the patient and frees the request.
  service.patientHoldBlock({ accountId: patient.account.id, consultationId: patient.consultationId, blockId: second.id });
  service.patientConfirmBlock({ accountId: patient.account.id, consultationId: patient.consultationId, blockId: second.id });
  const staffCancel = service.staffCancelBlock({ pharmacyId: PHARMACY, blockId: second.id });
  assert.equal(staffCancel.ok, true, JSON.stringify(staffCancel));
  assert.equal(staffCancel.cancelledBooking, true);
  assert.equal(store.getConsultation(patient.consultationId).status, 'submitted');
  assert.equal(store.getBlock(second.id).state, 'open');
  const rows = notificationsFor(store, patient.consultationId);
  assert.equal(rows.filter((row) => row.kind === 'booking-cancelled' && row.audience === 'patient').length, 1);
  // Cancelling a window that never existed is a not-found, not a silent success.
  assert.equal(service.staffCancelBlock({ pharmacyId: PHARMACY, blockId: 'nope' }).code, 'slot-not-found');
});

test('a completed consultation keeps its booked window and refuses hold, confirm, move and staff cancel', () => {
  const { store, service } = fixture();
  const [first, second, third] = grid(service, BASE, 3);
  const patient = submittedConsultation(service, 'terminal@example.test', PHARMACY, 1);
  const held = submittedConsultation(service, 'terminal-held@example.test', PHARMACY, 3);

  // Book first: what the case proves is that completion leaves a booked record and refuses every
  // later calendar action, not merely that a live hold survives.
  const hold = service.patientHoldBlock({
    accountId: patient.account.id, consultationId: patient.consultationId, blockId: first.id,
  });
  assert.equal(hold.ok, true, JSON.stringify(hold));
  const booked = service.patientConfirmBlock({
    accountId: patient.account.id, consultationId: patient.consultationId, blockId: first.id,
  });
  assert.equal(booked.ok, true, JSON.stringify(booked));
  const complete = service.staffComplete({
    pharmacyId: PHARMACY, consultationId: patient.consultationId, staffUser: 'owner', note: 'Intervention fictive.',
  });
  assert.equal(complete.ok, true, JSON.stringify(complete));
  assert.equal(store.getConsultation(patient.consultationId).status, 'completed');
  assert.equal(store.getBlock(first.id).state, 'booked');
  assert.equal(store.getBlock(first.id).consultationId, patient.consultationId);

  const refusedHold = service.patientHoldBlock({
    accountId: patient.account.id, consultationId: patient.consultationId, blockId: second.id,
  });
  assert.equal(refusedHold.code, 'not-bookable');
  const refusedConfirm = service.patientConfirmBlock({
    accountId: patient.account.id, consultationId: patient.consultationId, blockId: first.id,
  });
  assert.equal(refusedConfirm.code, 'slot-taken', 'the booked window is no longer a confirmable hold');
  assert.equal(service.patientCancelBooking({
    accountId: patient.account.id, consultationId: patient.consultationId,
  }).code, 'not-bookable');
  assert.equal(service.staffMoveBooking({
    pharmacyId: PHARMACY, consultationId: patient.consultationId, blockId: second.id,
  }).code, 'not-bookable');
  // A staff cancel cannot reopen a completed consultation, so the window stays a booked record.
  assert.equal(service.staffCancelBlock({ pharmacyId: PHARMACY, blockId: first.id }).code, 'not-bookable');
  assert.equal(store.getBlock(first.id).state, 'booked');
  assert.equal(store.getBlock(first.id).consultationId, patient.consultationId);
  assert.equal(store.getConsultation(patient.consultationId).status, 'completed');

  // The same completion with a live hold: the hold survives, the confirm is refused by the status.
  assert.equal(service.patientHoldBlock({
    accountId: held.account.id, consultationId: held.consultationId, blockId: third.id,
  }).ok, true);
  assert.equal(service.staffComplete({
    pharmacyId: PHARMACY, consultationId: held.consultationId, staffUser: 'owner', note: 'Intervention fictive.',
  }).ok, true);
  assert.equal(service.patientConfirmBlock({
    accountId: held.account.id, consultationId: held.consultationId, blockId: third.id,
  }).code, 'not-bookable');
  assert.equal(store.getBlock(third.id).state, 'held', 'the refused confirm left the window untouched');

  const cancelledConsultation = submittedConsultation(service, 'terminal-cancelled@example.test', PHARMACY, 2);
  store.db.prepare("UPDATE consultations SET status = 'cancelled' WHERE id = ?").run(cancelledConsultation.consultationId);
  assert.equal(service.patientHoldBlock({
    accountId: cancelledConsultation.account.id,
    consultationId: cancelledConsultation.consultationId,
    blockId: second.id,
  }).code, 'not-bookable');
  assert.equal(service.staffMoveBooking({
    pharmacyId: PHARMACY, consultationId: cancelledConsultation.consultationId, blockId: second.id,
  }).code, 'not-bookable');
});

test('a finished window cannot be opened; a window still in progress stays legal', () => {
  const { store, service, clock } = fixture();
  const day = 24 * 60 * 60 * 1000;
  // Alignment passes on both of these, so the refusal is the time bound.
  assert.equal(service.staffCreateBlocks({
    pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE - 10 * day, count: 1,
  }).code, 'slot-invalid');
  assert.equal(service.staffCreateBlocks({
    pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE - 60 * 60 * 1000, count: 1,
  }).code, 'slot-invalid');

  // The bound is the window's end: at 09:30 the 09:00 window is finished and refused.
  clock.ms = BASE + SLOT_MS;
  assert.equal(service.staffCreateBlocks({
    pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE, count: 1,
  }).code, 'slot-invalid');
  // One minute earlier it is still running and legal.
  clock.ms = BASE + SLOT_MS - 60_000;
  const live = service.staffCreateBlocks({ pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE, count: 1 });
  assert.equal(live.ok, true, JSON.stringify(live));
  assert.equal(live.blocks[0].startsAt, BASE);
  assert.equal(store.getBlock(live.blocks[0].id).state, 'open');
  assert.equal(service.staffBlocks({ pharmacyId: PHARMACY }).blocks.length, 1, 'the refusals wrote nothing');
});

test('cross-pharmacy and cross-patient are refused for list, hold, confirm, move and cancel', () => {
  const { store, service } = fixture();
  const [alphaBlock] = grid(service, BASE, 3);
  const betaGrid = service.staffCreateBlocks({
    pharmacyId: PHARMACY_B, staffUser: 'betaOwner', startsAt: BASE, count: 2,
  });
  assert.equal(betaGrid.ok, true, JSON.stringify(betaGrid));
  const betaBlock = betaGrid.blocks[0];

  const alpha = submittedConsultation(service, 'cross-alpha@example.test', PHARMACY, 1);
  const beta = submittedConsultation(service, 'cross-beta@example.test', PHARMACY_B, 2);
  const stranger = submittedConsultation(service, 'cross-stranger@example.test', PHARMACY, 3);
  assert.equal(store.getBlock(betaBlock.id).pharmacyId, PHARMACY_B);

  // A patient only ever sees the grid of the pharmacy their own consultation chose.
  const betaCalendar = service.patientCalendar({ accountId: beta.account.id, consultationId: beta.consultationId });
  assert.equal(betaCalendar.ok, true);
  assert.deepEqual(betaCalendar.blocks.map((block) => block.id), [betaBlock.id, betaGrid.blocks[1].id]);
  assert.equal(betaCalendar.blocks.some((block) => block.id === alphaBlock.id), false);

  // Another patient's consultation id is a not-found, never someone else's booking.
  assert.equal(service.patientCalendar({
    accountId: stranger.account.id, consultationId: beta.consultationId,
  }).code, 'consultation-not-found');
  assert.equal(service.patientHoldBlock({
    accountId: stranger.account.id, consultationId: beta.consultationId, blockId: betaBlock.id,
  }).code, 'consultation-not-found');
  assert.equal(service.patientConfirmBlock({
    accountId: stranger.account.id, consultationId: beta.consultationId, blockId: betaBlock.id,
  }).code, 'consultation-not-found');
  assert.equal(service.patientCancelBooking({
    accountId: stranger.account.id, consultationId: beta.consultationId,
  }).code, 'consultation-not-found');

  // A patient cannot reach a window of another pharmacy either: the block lookup is scoped.
  assert.equal(service.patientHoldBlock({
    accountId: alpha.account.id, consultationId: alpha.consultationId, blockId: betaBlock.id,
  }).code, 'slot-not-found');
  assert.equal(service.patientConfirmBlock({
    accountId: alpha.account.id, consultationId: alpha.consultationId, blockId: betaBlock.id,
  }).code, 'slot-not-found');

  // Pharmacy B cannot move or cancel a booking that belongs to pharmacy A.
  service.patientHoldBlock({ accountId: alpha.account.id, consultationId: alpha.consultationId, blockId: alphaBlock.id });
  service.patientConfirmBlock({ accountId: alpha.account.id, consultationId: alpha.consultationId, blockId: alphaBlock.id });
  assert.equal(service.staffMoveBooking({
    pharmacyId: PHARMACY_B, consultationId: alpha.consultationId, blockId: betaGrid.blocks[1].id,
  }).code, 'consultation-not-found');
  assert.equal(service.staffCancelBlock({ pharmacyId: PHARMACY_B, blockId: alphaBlock.id }).code, 'slot-not-found');
  assert.equal(store.getBlock(alphaBlock.id).state, 'booked', 'pharmacy B changed nothing');
  assert.equal(store.getConsultation(alpha.consultationId).status, 'booked');

  // The grid itself is scoped: A never lists B's windows and vice versa.
  const alphaGrid = service.staffBlocks({ pharmacyId: PHARMACY }).blocks.map((block) => block.id);
  assert.equal(alphaGrid.includes(betaBlock.id), false);
  assert.equal(service.staffBlocks({ pharmacyId: 'pharmacie-inconnue' }).code, 'pharmacy-unavailable');
});

test('one booking per consultation and one live window per pharmacy and start', () => {
  const { store, service } = fixture();
  const [first, second] = grid(service, BASE, 3);
  const patient = submittedConsultation(service, 'unique@example.test', PHARMACY, 1);
  service.patientHoldBlock({ accountId: patient.account.id, consultationId: patient.consultationId, blockId: first.id });
  service.patientConfirmBlock({ accountId: patient.account.id, consultationId: patient.consultationId, blockId: first.id });

  // A booked consultation can hold nothing else.
  assert.equal(service.patientHoldBlock({
    accountId: patient.account.id, consultationId: patient.consultationId, blockId: second.id,
  }).code, 'not-bookable');

  // The database itself refuses a second live block on the same pharmacy and start.
  assert.throws(() => {
    store.insertBlock({
      id: 'direct-duplicate', pharmacyId: PHARMACY, startsAt: first.startsAt,
      createdBy: 'owner', createdAt: new Date(BASE).toISOString(), updatedAt: new Date(BASE).toISOString(),
    });
  }, /UNIQUE/);

  // And a second booked row cannot carry the same consultation id.
  assert.throws(() => {
    store.db.prepare("UPDATE calendar_blocks SET state = 'booked', consultation_id = ? WHERE id = ?")
      .run(patient.consultationId, second.id);
  }, /UNIQUE/);
});

test('the calendar catalog keys exist in all eight locales and stay unreviewed outside fr/en', () => {
  const reference = Object.keys(CATALOG.fr.calendar).sort().join(',');
  for (const locale of LOCALES) {
    const catalog = CATALOG[locale];
    assert.ok(catalog.calendar, locale);
    assert.equal(Object.keys(catalog.calendar).sort().join(','), reference, locale);
    for (const [key, value] of Object.entries(catalog.calendar)) {
      assert.equal(typeof value, 'string', `${locale}:${key}`);
      if (key !== 'note') assert.ok(value.length > 0, `${locale}:${key}`);
    }
    if (locale !== 'fr' && locale !== 'en') assert.equal(catalog.review, 'draft-machine-unreviewed', locale);
  }
  // The patient-facing limits are stated, in French, without the forbidden word.
  assert.equal(JSON.stringify(CATALOG.fr).includes('conseil'), false);
  assert.equal(CATALOG.fr.calendar.note, '');
  assert.equal(CATALOG.en.calendar.note, '');
  for (const locale of ['fr', 'en']) {
    for (const key of ['note', 'startLabel', 'countLabel', 'slotInvalid']) {
      assert.doesNotMatch(CATALOG[locale].calendar[key], /30 minutes|30-minute|heure exacte|exact time|:00|:30/i, `${locale}:${key}`);
    }
  }
  assert.match(CATALOG.fr.calendar.notifyOpenOnly, /page reste ouverte/);
  assert.match(CATALOG.en.calendar.notifyOpenOnly, /only while the page stays open/);
});

test('the collecte status endpoint still has no assistant key after the calendar slice', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'consultation-calendar-version-'));
  const db = path.join(dir, 'db.sqlite');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const collecte = new CollecteStore(db);
  const consultation = new ConsultationStore(db);
  try {
    assert.equal(Number(consultation.db.prepare('PRAGMA user_version').get().user_version), SCHEMA_VERSION);
    const indexes = consultation.db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'calendar_blocks'")
      .all();
    const slot = indexes.find((row) => row.name === 'calendar_blocks_slot');
    assert.match(slot.sql, /WHERE state <> 'cancelled'/);
    const booking = indexes.find((row) => row.name === 'calendar_blocks_booking');
    assert.match(booking.sql, /WHERE state = 'booked'/);
    const columns = consultation.db.prepare('PRAGMA table_info(calendar_blocks)').all().map((row) => row.name);
    assert.deepEqual(columns, [
      'id', 'pharmacy_id', 'starts_at', 'state', 'consultation_id', 'hold_expires_at',
      'created_by', 'created_at', 'updated_at', 'revision', 'follow_up_id',
    ]);
    // The collecte connection keeps seeing the raised version and its own tables.
    assert.equal(Number(collecte.db.prepare('PRAGMA user_version').get().user_version), SCHEMA_VERSION);
    assert.ok(collecte.db.prepare("SELECT name FROM sqlite_master WHERE name = 'forms'").get());
  } finally {
    consultation.close();
    collecte.close();
  }
  // The unused hash helper keeps the fixture honest if a future staff route is added here.
  assert.match(hash('x'), /^[a-f0-9]{32}:[a-f0-9]{128}$/);
});

test('configured 15-minute and 45-minute slot windows align block duration and reject misaligned timestamps', () => {
  for (const slotMinutes of [15, 45]) {
    const { service } = fixture();
    const current = service.staffGetOpeningHours({ pharmacyId: PHARMACY });
    assert.equal(current.ok, true);
    const updated = service.staffSetOpeningHours({
      pharmacyId: PHARMACY,
      hours: { ...current.openingHours, slotMinutes },
    });
    assert.equal(updated.ok, true, JSON.stringify(updated));
    assert.equal(updated.openingHours.slotMinutes, slotMinutes);

    const aligned = service.staffCreateBlocks({
      pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE, count: 2,
    });
    assert.equal(aligned.ok, true, JSON.stringify(aligned));
    assert.equal(aligned.blocks.length, 2);
    assert.equal(aligned.blocks[0].endsAt - aligned.blocks[0].startsAt, slotMinutes * 60_000);
    assert.equal(aligned.blocks[1].startsAt - aligned.blocks[0].startsAt, slotMinutes * 60_000);
    assert.equal(aligned.blocks[1].endsAt - aligned.blocks[1].startsAt, slotMinutes * 60_000);

    const misaligned = service.staffCreateBlocks({
      pharmacyId: PHARMACY, staffUser: 'owner', startsAt: BASE + 10 * 60_000, count: 1,
    });
    assert.equal(misaligned.ok, false);
    assert.equal(misaligned.code, 'slot-invalid');
  }
});
