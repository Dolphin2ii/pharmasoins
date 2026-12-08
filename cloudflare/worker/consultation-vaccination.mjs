import { VaccinationMemoryStore } from '../../clinical/shared/vaccination-domain.mjs';
import { json } from './util.mjs';

export const VACCINATION_GET_ACTIONS = [
  'pharmacy-vaccination-bootstrap',
  'pharmacy-vaccination-manifest',
  'pharmacy-vaccination-settings',
  'pharmacy-vaccination-backup-status',
];

export const VACCINATION_POST_ACTIONS = [
  'pharmacy-vaccination-settings',
  'pharmacy-vaccination-appointment-save',
  'pharmacy-vaccination-appointment-delete',
  'pharmacy-vaccination-shingrix-second',
  'pharmacy-vaccination-return-interest',
  'pharmacy-vaccination-interest-save',
  'pharmacy-vaccination-interest-delete',
  'pharmacy-vaccination-bulk-review',
  'pharmacy-vaccination-backup-export',
  'pharmacy-vaccination-backup-restore',
];

export const VACCINATION_ACTIONS = [
  ...new Set([...VACCINATION_GET_ACTIONS, ...VACCINATION_POST_ACTIONS]),
];

const WORKER_BACKUP_FORMAT = 'pharmasoins-vaccination-encrypted';

function parseExpectedRevision(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value)) {
    const rev = Number(value);
    return Number.isSafeInteger(rev) ? rev : null;
  }
  return null;
}

function mapDomainError(error) {
  if (error?.code === 'BAD_REQUEST') {
    return json(400, { ok: false, code: 'bad_request', message: error.message });
  }
  if (error?.code === 'CONFLICT') {
    return json(409, {
      ok: false,
      code: 'conflict',
      message: error.message,
      ...(error.remoteRevision !== undefined ? { remoteRevision: error.remoteRevision } : {}),
      ...(error.remoteUpdatedAt !== undefined ? { remoteUpdatedAt: error.remoteUpdatedAt } : {}),
    });
  }
  if (error?.code === 'GONE') {
    return json(410, { ok: false, code: 'gone', message: error.message });
  }
  throw error;
}

async function loadTenantStore(db, pharmacyId, cryptoOps) {
  const [settingsRow, apptRows, interestRows] = await db.batch([
    db.prepare(`
      SELECT manifest_updated_at, settings_updated_at, ciphertext
      FROM consultation_vaccination_settings WHERE pharmacy_id = ?
    `).bind(pharmacyId),
    db.prepare(`
      SELECT appointment_id, revision, deleted, updated_at, deleted_at, ciphertext
      FROM consultation_vaccination_appointments WHERE pharmacy_id = ?
    `).bind(pharmacyId),
    db.prepare(`
      SELECT interest_id, status, revision, deleted, updated_at, deleted_at, ciphertext
      FROM consultation_vaccination_interests WHERE pharmacy_id = ?
    `).bind(pharmacyId),
  ]);

  const settingsPlain = {};
  const sRow = settingsRow?.results?.[0] ?? null;
  if (sRow?.ciphertext) {
    try {
      Object.assign(settingsPlain, JSON.parse(await cryptoOps.open(`${pharmacyId}:vacc-settings`, sRow.ciphertext)));
    } catch { /* corrupt settings row stays default */ }
  }

  const appointments = {};
  for (const row of apptRows?.results ?? []) {
    if (row.ciphertext) {
      try {
        const rec = JSON.parse(await cryptoOps.open(`${pharmacyId}:vacc-appt:${row.appointment_id}`, row.ciphertext));
        appointments[row.appointment_id] = {
          ...rec,
          id: row.appointment_id,
          revision: Number(row.revision || 0),
          deleted: Boolean(row.deleted),
          updatedAt: row.updated_at,
          deletedAt: row.deleted_at ?? null,
        };
        continue;
      } catch { /* fallback below if tombstone */ }
    }
    if (row.deleted) {
      appointments[row.appointment_id] = {
        id: row.appointment_id,
        date: '',
        time: '',
        name: '',
        phone: '',
        ramq: '',
        birthDate: '',
        vaccines: {},
        vaccineDetails: {},
        otherVaccine: '',
        callNumber: '',
        status: 'annule',
        notes: '',
        revision: Number(row.revision || 0),
        createdAt: row.updated_at,
        updatedAt: row.updated_at,
        deleted: true,
        deletedAt: row.deleted_at ?? row.updated_at,
      };
    }
  }

  const interests = {};
  for (const row of interestRows?.results ?? []) {
    if (row.ciphertext) {
      try {
        const rec = JSON.parse(await cryptoOps.open(`${pharmacyId}:vacc-int:${row.interest_id}`, row.ciphertext));
        interests[row.interest_id] = {
          ...rec,
          id: row.interest_id,
          status: row.status,
          revision: Number(row.revision || 0),
          deleted: Boolean(row.deleted),
          updatedAt: row.updated_at,
          deletedAt: row.deleted_at ?? null,
        };
        continue;
      } catch { /* fallback below if tombstone */ }
    }
    if (row.deleted) {
      interests[row.interest_id] = {
        id: row.interest_id,
        name: '',
        phone: '',
        ramq: '',
        birthDate: '',
        vaccines: {},
        vaccineDetails: {},
        otherVaccine: '',
        notes: '',
        status: row.status || 'a_appeler',
        appointmentId: '',
        revision: Number(row.revision || 0),
        createdAt: row.updated_at,
        updatedAt: row.updated_at,
        deleted: true,
        deletedAt: row.deleted_at ?? row.updated_at,
      };
    }
  }

  const store = new VaccinationMemoryStore(pharmacyId, {
    manifestUpdatedAt: sRow?.manifest_updated_at || '1970-01-01T00:00:00.000Z',
    settingsUpdatedAt: sRow?.settings_updated_at || '',
    settings: settingsPlain,
    appointments,
    interests,
  });
  return { store, before: store.toPlainState(), hasSettingsRow: Boolean(sRow) };
}

async function persistDiff(db, pharmacyId, store, before, hasSettingsRow, cryptoOps) {
  const after = store.toPlainState();
  const stmts = [];

  const settingsChanged = !hasSettingsRow
    || after.manifestUpdatedAt !== before.manifestUpdatedAt
    || after.settingsUpdatedAt !== before.settingsUpdatedAt
    || JSON.stringify(after.settings) !== JSON.stringify(before.settings);
  if (settingsChanged) {
    const sealedSettings = await cryptoOps.seal(`${pharmacyId}:vacc-settings`, JSON.stringify(after.settings));
    stmts.push(
      db.prepare(`
        INSERT INTO consultation_vaccination_settings (pharmacy_id, manifest_updated_at, settings_updated_at, ciphertext)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(pharmacy_id) DO UPDATE SET
          manifest_updated_at = excluded.manifest_updated_at,
          settings_updated_at = excluded.settings_updated_at,
          ciphertext = excluded.ciphertext
      `).bind(pharmacyId, after.manifestUpdatedAt, after.settingsUpdatedAt, sealedSettings),
    );
  }

  for (const [id, rec] of Object.entries(after.appointments)) {
    const prev = before.appointments[id];
    if (prev && Number(prev.revision) === Number(rec.revision) && Boolean(prev.deleted) === Boolean(rec.deleted)
        && prev.updatedAt === rec.updatedAt && JSON.stringify(prev.vaccineDetails) === JSON.stringify(rec.vaccineDetails)) {
      continue;
    }
    const sealed = rec.deleted
      ? ''
      : await cryptoOps.seal(`${pharmacyId}:vacc-appt:${id}`, JSON.stringify(rec));
    stmts.push(
      db.prepare(`
        INSERT INTO consultation_vaccination_appointments
          (pharmacy_id, appointment_id, revision, deleted, updated_at, deleted_at, ciphertext)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(pharmacy_id, appointment_id) DO UPDATE SET
          revision = excluded.revision,
          deleted = excluded.deleted,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at,
          ciphertext = excluded.ciphertext
      `).bind(pharmacyId, id, Number(rec.revision || 0), rec.deleted ? 1 : 0, rec.updatedAt, rec.deletedAt ?? null, sealed),
    );
  }

  for (const [id, rec] of Object.entries(after.interests)) {
    const prev = before.interests[id];
    if (prev && Number(prev.revision) === Number(rec.revision) && Boolean(prev.deleted) === Boolean(rec.deleted)
        && prev.status === rec.status && prev.updatedAt === rec.updatedAt
        && JSON.stringify(prev.vaccineDetails) === JSON.stringify(rec.vaccineDetails)) {
      continue;
    }
    const sealed = rec.deleted
      ? ''
      : await cryptoOps.seal(`${pharmacyId}:vacc-int:${id}`, JSON.stringify(rec));
    stmts.push(
      db.prepare(`
        INSERT INTO consultation_vaccination_interests
          (pharmacy_id, interest_id, status, revision, deleted, updated_at, deleted_at, ciphertext)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(pharmacy_id, interest_id) DO UPDATE SET
          status = excluded.status,
          revision = excluded.revision,
          deleted = excluded.deleted,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at,
          ciphertext = excluded.ciphertext
      `).bind(pharmacyId, id, rec.status || 'a_appeler', Number(rec.revision || 0), rec.deleted ? 1 : 0,
        rec.updatedAt, rec.deletedAt ?? null, sealed),
    );
  }

  if (stmts.length) await db.batch(stmts);
}

export async function handleVaccinationAction(action, db, pharmacy, body, cryptoOps) {
  if (!cryptoOps?.seal || !cryptoOps?.open) {
    return json(500, { ok: false, code: 'unavailable', message: 'Chiffrement indisponible.' });
  }
  const pharmacyId = pharmacy.id;
  if (action === 'pharmacy-vaccination-backup-status') {
    return json(200, { ok: true, configured: true, encryptedAtRest: true, legacyImportSupported: false });
  }

  try {
    const { store, before, hasSettingsRow } = await loadTenantStore(db, pharmacyId, cryptoOps);

    if (action === 'pharmacy-vaccination-bootstrap') {
      return json(200, { ok: true, ...store.bootstrap() });
    }
    if (action === 'pharmacy-vaccination-manifest') {
      return json(200, { ok: true, ...store.getManifest() });
    }
    if (action === 'pharmacy-vaccination-settings') {
      if (body === null) return json(200, { ok: true, ...store.getSettings() });
      const res = store.putSettings(body?.settings, body?.baseUpdatedAt);
      await persistDiff(db, pharmacyId, store, before, hasSettingsRow, cryptoOps);
      return json(200, { ok: true, ...res });
    }
    if (action === 'pharmacy-vaccination-appointment-save') {
      const appointment = body?.appointment ?? body;
      const id = String(body?.id || appointment?.id || '');
      const expected = parseExpectedRevision(body?.baseRevision ?? appointment?.revision ?? 0);
      if (!id || expected === null) {
        return json(400, { ok: false, code: 'bad_request', message: 'Identifiant ou révision invalide' });
      }
      let link = null;
      if (body?.interestId !== undefined && body?.interestId !== null && body?.interestId !== '') {
        if (typeof body.interestId !== 'string' || body.interestId.length > 100) {
          return json(400, { ok: false, code: 'bad_request', message: 'Identifiant de liste d’attente invalide' });
        }
        const interestRevision = parseExpectedRevision(body.interestRevision);
        if (interestRevision === null) {
          return json(400, { ok: false, code: 'bad_request', message: 'Révision de liste d’attente requise et valide' });
        }
        link = { id: body.interestId, expectedRevision: interestRevision };
      }
      const res = store.putAppointment(appointment, id, expected, link);
      await persistDiff(db, pharmacyId, store, before, hasSettingsRow, cryptoOps);
      return json(200, { ok: true, ...res });
    }
    if (action === 'pharmacy-vaccination-appointment-delete') {
      const id = String(body?.id || '');
      const expected = parseExpectedRevision(body?.baseRevision);
      if (!id || expected === null) {
        return json(400, { ok: false, code: 'bad_request', message: 'Identifiant ou révision invalide' });
      }
      const res = store.deleteAppointment(id, expected);
      await persistDiff(db, pharmacyId, store, before, hasSettingsRow, cryptoOps);
      return json(200, { ok: true, ...res });
    }
    if (action === 'pharmacy-vaccination-shingrix-second') {
      const id = String(body?.id || '');
      const expected = parseExpectedRevision(body?.baseRevision);
      if (!id || expected === null) {
        return json(400, { ok: false, code: 'bad_request', message: 'Identifiant ou révision invalide' });
      }
      const res = store.scheduleShingrixSecondDose(id, expected);
      await persistDiff(db, pharmacyId, store, before, hasSettingsRow, cryptoOps);
      return json(200, { ok: true, ...res });
    }
    if (action === 'pharmacy-vaccination-return-interest') {
      const id = String(body?.id || '');
      const expected = parseExpectedRevision(body?.baseRevision);
      if (!id || expected === null) {
        return json(400, { ok: false, code: 'bad_request', message: 'Identifiant ou révision invalide' });
      }
      if (body?.interestId !== undefined && (typeof body.interestId !== 'string' || !body.interestId || body.interestId.length > 100)) {
        return json(400, { ok: false, code: 'bad_request', message: 'Identifiant de liste d’attente invalide' });
      }
      const interestRevision = body?.interestRevision === undefined ? undefined : parseExpectedRevision(body.interestRevision);
      if (interestRevision === null) {
        return json(400, { ok: false, code: 'bad_request', message: 'Révision de liste d’attente invalide' });
      }
      const res = store.returnAppointmentToInterest(body?.appointment ?? body, id, expected, {
        id: body?.interestId,
        expectedRevision: interestRevision,
      });
      await persistDiff(db, pharmacyId, store, before, hasSettingsRow, cryptoOps);
      return json(200, { ok: true, ...res });
    }
    if (action === 'pharmacy-vaccination-interest-save') {
      const interest = body?.interest ?? body;
      const id = String(body?.id || interest?.id || '');
      const expected = parseExpectedRevision(body?.baseRevision ?? interest?.revision ?? 0);
      if (!id || expected === null) {
        return json(400, { ok: false, code: 'bad_request', message: 'Identifiant ou révision invalide' });
      }
      const res = store.putInterest(interest, id, expected);
      await persistDiff(db, pharmacyId, store, before, hasSettingsRow, cryptoOps);
      return json(200, { ok: true, ...res });
    }
    if (action === 'pharmacy-vaccination-interest-delete') {
      const id = String(body?.id || '');
      const expected = parseExpectedRevision(body?.baseRevision);
      if (!id || expected === null) {
        return json(400, { ok: false, code: 'bad_request', message: 'Identifiant ou révision invalide' });
      }
      const res = store.deleteInterest(id, expected);
      await persistDiff(db, pharmacyId, store, before, hasSettingsRow, cryptoOps);
      return json(200, { ok: true, ...res });
    }
    if (action === 'pharmacy-vaccination-bulk-review') {
      const res = store.bulkReviewPreImmunization(body ?? {});
      await persistDiff(db, pharmacyId, store, before, hasSettingsRow, cryptoOps);
      return json(200, { ok: true, ...res });
    }
    if (action === 'pharmacy-vaccination-backup-export') {
      const payload = store.exportPayload();
      const cipher = await cryptoOps.seal(`${pharmacyId}:vacc-backup`, JSON.stringify(payload));
      const stamp = String(payload.exportedAt || new Date().toISOString()).replace(/[:.]/g, '-');
      return json(200, {
        ok: true,
        filename: `vaccination-${pharmacyId.replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'pharmacie'}-${stamp}.json`,
        envelope: { format: WORKER_BACKUP_FORMAT, version: 1, cipher },
      });
    }
    if (action === 'pharmacy-vaccination-backup-restore') {
      const envObj = body?.envelope;
      if (!envObj || envObj.format !== WORKER_BACKUP_FORMAT || envObj.version !== 1 || typeof envObj.cipher !== 'string') {
        return json(400, { ok: false, code: 'backup-invalid', message: 'Sauvegarde chiffrée invalide ou créée pour une autre pharmacie.' });
      }
      let payload;
      try {
        payload = JSON.parse(await cryptoOps.open(`${pharmacyId}:vacc-backup`, envObj.cipher));
      } catch {
        return json(400, { ok: false, code: 'backup-invalid', message: 'Sauvegarde chiffrée invalide ou créée pour une autre pharmacie.' });
      }
      const replace = body?.replace === true;
      store.validateBackupPayload(payload, { replace });
      if (body?.preview === true) {
        return json(200, {
          ok: true,
          preview: true,
          appointments: payload.appointments.length,
          interests: payload.interests.length,
          exportedAt: typeof payload.exportedAt === 'string' ? payload.exportedAt : null,
        });
      }
      if (body?.confirm !== true) {
        return json(400, { ok: false, code: 'restore-unconfirmed', message: 'Confirmation explicite requise.' });
      }
      const res = store.importPayload(payload, { replace });
      await persistDiff(db, pharmacyId, store, before, hasSettingsRow, cryptoOps);
      return json(200, { ok: true, ...res, exportedAt: typeof payload.exportedAt === 'string' ? payload.exportedAt : null });
    }

    return json(404, { ok: false, code: 'not-found' });
  } catch (error) {
    return mapDomainError(error);
  }
}
