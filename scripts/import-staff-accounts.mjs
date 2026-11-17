#!/usr/bin/env node
// Import pharmacy staff account identifiers and one-way password hashes from Réclamacie's
// clinical-auth SQLite database into a protected local snapshot file. This is an account-only
// snapshot: it reads the accounts and pharmacies tables, copies the database files to a private
// temporary directory before opening them, and never prints a hash or a password. Patient tables,
// sessions and the rest of the source database are not read. Re-run after a Réclamacie password
// change; the consultation service reads this file at boot, so a restart is required.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { STAFF_FILE_FORMAT, STAFF_FILE_VERSION } from '../clinical/consultation/staff-accounts.mjs';

const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const value = process.argv[index];
  if (!value.startsWith('--')) continue;
  const [key, inline] = value.slice(2).split('=');
  args.set(key, inline ?? (process.argv[index + 1]?.startsWith('--') ? 'true' : process.argv[index + 1] ?? 'true'));
  if (inline === undefined && process.argv[index + 1] && !process.argv[index + 1].startsWith('--')) index += 1;
}

const source = args.get('source');
const out = args.get('out');
const namesFile = args.get('names') || path.join(import.meta.dirname, '..', 'deploy', 'consultation', 'pharmacy-names.json');
const dryRun = args.get('dry-run') === 'true';

if (!source || !out) {
  console.error('Usage: node scripts/import-staff-accounts.mjs --source <auth.sqlite> --out <accounts.json> [--names <names.json>] [--dry-run]');
  process.exit(2);
}

const digest = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const sourceFiles = [source, `${source}-wal`, `${source}-shm`].filter((file) => fs.existsSync(file));
if (!sourceFiles.includes(source)) {
  console.error('Source auth database not found');
  process.exit(2);
}

const before = new Map(sourceFiles.map((file) => [file, digest(file)]));
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aipharmagent-staff-'));
fs.chmodSync(tempDir, 0o700);
const copy = path.join(tempDir, 'auth.sqlite');
try {
  for (const file of sourceFiles) {
    fs.copyFileSync(file, file === source ? copy : `${copy}${path.basename(file).slice(path.basename(source).length)}`);
  }
  const names = fs.existsSync(namesFile) ? JSON.parse(fs.readFileSync(namesFile, 'utf8')) : {};
  // A re-import regenerates credentials from the source. Trusted roles are operator data, not source
  // data: they are preserved only for the exact same username AND pharmacy, and never invented.
  let priorRoles = new Map();
  try {
    const prior = JSON.parse(fs.readFileSync(out, 'utf8'));
    if (prior?.format === STAFF_FILE_FORMAT && Array.isArray(prior.accounts)) {
      priorRoles = new Map(prior.accounts.map((entry) => [
        `${entry.username}\u0000${entry.pharmacyId}`, entry.role === 'pharmacist' ? 'pharmacist' : null,
      ]));
    }
  } catch { /* no previous protected file: nothing to preserve */ }
  const db = new DatabaseSync(copy);
  let rows;
  try {
    rows = db.prepare(`SELECT accounts.username AS username, accounts.pharmacy_id AS pharmacy_id,
      pharmacies.name AS pharmacy_name, accounts.password_salt AS salt, accounts.password_hash AS hash
      FROM accounts JOIN pharmacies ON pharmacies.id = accounts.pharmacy_id
      ORDER BY accounts.username`).all();
  } finally {
    db.close();
  }
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('No staff accounts found in source');
  const accounts = rows.map((row) => {
    const username = String(row.username ?? '').trim().toLowerCase();
    const pharmacyId = String(row.pharmacy_id ?? '');
    const salt = Buffer.from(row.salt ?? []);
    const hash = Buffer.from(row.hash ?? []);
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(username)) throw new Error('Invalid source username');
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(pharmacyId)) throw new Error('Invalid source pharmacy id');
    if (salt.length !== 16 || hash.length !== 32) throw new Error('Unsupported source password hash');
    const sourceName = String(row.pharmacy_name ?? '').trim();
    const verified = typeof names[pharmacyId] === 'string' ? names[pharmacyId].trim() : '';
    const pharmacyName = verified || (sourceName && sourceName !== pharmacyId && sourceName !== 'default'
      ? sourceName : `Pharmacie ${pharmacyId}`);
    const priorRole = priorRoles.get(`${username}\u0000${pharmacyId}`) ?? null;
    return {
      username, pharmacyId, pharmacyName,
      salt: salt.toString('hex'), hash: hash.toString('hex'),
      ...(priorRole ? { role: priorRole } : {}),
    };
  });
  if (new Set(accounts.map((entry) => entry.username)).size !== accounts.length) throw new Error('Duplicate username in source');
  if (new Set(accounts.map((entry) => entry.pharmacyId)).size !== accounts.length) throw new Error('Duplicate pharmacy in source');
  const document = {
    format: STAFF_FILE_FORMAT,
    version: STAFF_FILE_VERSION,
    source: 'reclamacie-clinical-auth',
    importedAt: new Date().toISOString(),
    accounts,
  };
  const serialized = `${JSON.stringify(document, null, 2)}\n`;
  const unchanged = [...before].every(([file, hash]) => digest(file) === hash);
  if (!unchanged) throw new Error('Source database changed while reading; nothing written');
  if (dryRun) {
    console.log(`dry-run: ${accounts.length} accounts / ${new Set(accounts.map((entry) => entry.pharmacyId)).size} pharmacies; source unchanged`);
    process.exit(0);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 });
  const temporary = `${out}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, serialized, { mode: 0o600 });
  fs.chmodSync(temporary, 0o600);
  fs.renameSync(temporary, out);
  fs.chmodSync(out, 0o600);
  console.log(`imported: ${accounts.length} accounts / ${new Set(accounts.map((entry) => entry.pharmacyId)).size} pharmacies; source unchanged`);
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
