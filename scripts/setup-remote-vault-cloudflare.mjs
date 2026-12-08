#!/usr/bin/env node
// Safe operator CLI for Option A: the zero-knowledge remote vault (/api/remote-vault/*) on Cloudflare
// Pages. Uses only Node built-ins and never throws an unhandled exception when offline or
// unauthenticated, so it is safe to run before anything is configured.
//
//   node scripts/setup-remote-vault-cloudflare.mjs --check [--url <origin>]
//   node scripts/setup-remote-vault-cloudflare.mjs --generate-pepper
//   node scripts/setup-remote-vault-cloudflare.mjs --apply [--db <name>] [--with-r2]

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_ORIGIN = 'https://pharmasoins.ca';
const DEFAULT_DB = 'pharmasoins-remote-vault';
const R2_BUCKET = 'pharmasoins-remote-vault';
const MIGRATION_REL = path.join('cloudflare', 'remote-vault-migrations', '0001_remote_vault.sql');
const IS_WINDOWS = process.platform === 'win32';
const NPX = IS_WINDOWS ? 'npx.cmd' : 'npx';
const WRANGLER = ['--yes', 'wrangler@4'];

function usage() {
  console.log(`Usage:
  node scripts/setup-remote-vault-cloudflare.mjs [--check] [--url <origin>]
  node scripts/setup-remote-vault-cloudflare.mjs --generate-pepper
  node scripts/setup-remote-vault-cloudflare.mjs --apply [--db <name>] [--with-r2]

Modes:
  --check            (default) Probe /api/remote-vault/status, check Wrangler auth and the local
                     migration, then print the exact next commands.
  --generate-pepper  Print a fresh 32-byte base64url value for REMOTE_VAULT_PEPPER.
  --apply            Create the D1 database and apply the migration (after confirming Wrangler
                     login). Add --with-r2 to also create the optional snapshot R2 bucket.

Options:
  --url <origin>     Origin to probe in --check mode (default ${DEFAULT_ORIGIN}).
  --db <name>        D1 database name for --apply (default ${DEFAULT_DB}).
  --with-r2          Also create the optional R2 bucket in --apply mode.
  --help, -h         Show this help.`);
}

function parseArgs(argv) {
  const opts = { mode: 'check', origin: DEFAULT_ORIGIN, db: DEFAULT_DB, withR2: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '--check': opts.mode = 'check'; break;
      case '--apply': opts.mode = 'apply'; break;
      case '--generate-pepper': opts.mode = 'generate-pepper'; break;
      case '--with-r2': opts.withR2 = true; break;
      case '--url': opts.origin = argv[i + 1] ?? opts.origin; i += 1; break;
      case '--db': opts.db = argv[i + 1] ?? opts.db; i += 1; break;
      case '--help':
      case '-h': opts.mode = 'help'; break;
      default:
        console.warn(`Ignoring unknown argument: ${arg}`);
    }
  }
  return opts;
}

function indent(text, prefix = '    ') {
  return String(text).trim().split(/\r?\n/).map((line) => `${prefix}${line}`).join('\n');
}

function runWrangler(args, { timeout = 120_000, capture = false } = {}) {
  const result = spawnSync(NPX, [...WRANGLER, ...args], {
    cwd: ROOT,
    shell: IS_WINDOWS,
    encoding: 'utf8',
    timeout,
    stdio: capture ? 'pipe' : 'inherit',
  });
  return {
    status: result.status ?? (result.error ? 1 : 0),
    error: result.error ?? null,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function checkWranglerAuth() {
  console.log('\nWrangler authentication:');
  const res = runWrangler(['whoami'], { timeout: 60_000, capture: true });
  const output = `${res.stdout}\n${res.stderr}`.trim();
  if (res.error) {
    console.log(`  ! Could not run Wrangler: ${res.error.message}`);
    return false;
  }
  if (res.status !== 0 || /not authenticated|not logged in|please run.*login/i.test(output)) {
    console.log('  ! Not logged in to Cloudflare Wrangler.');
    if (output) console.log(indent(output));
    console.log('    Run: npx wrangler@4 login');
    return false;
  }
  const summary = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(-3).join(' | ');
  console.log(`  OK ${summary || 'authenticated'}`);
  return true;
}

async function probeStatus(origin) {
  const url = `${String(origin).replace(/\/+$/, '')}/api/remote-vault/status`;
  console.log(`\nStatus endpoint: ${url}`);
  const signal = typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(10_000) : undefined;
  try {
    const response = await fetch(url, { headers: { accept: 'application/json' }, signal });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    console.log(`  HTTP ${response.status}`);
    if (body) {
      console.log(`  Body: ${JSON.stringify(body)}`);
      if (body.configured) {
        console.log('  OK Remote vault is configured on this deployment.');
      } else {
        console.log('  ! Remote vault is not configured yet (REMOTE_VAULT_DB is unbound).');
      }
    } else {
      console.log(`  Body: ${text.slice(0, 300)}`);
    }
    return { ok: response.ok, status: response.status, body };
  } catch (err) {
    console.log(`  ! Probe failed: ${err?.message || err}`);
    return { ok: false, error: err };
  }
}

function checkMigration() {
  const file = path.join(ROOT, MIGRATION_REL);
  console.log(`\nLocal migration: ${MIGRATION_REL}`);
  if (fs.existsSync(file)) {
    console.log(`  OK ${fs.statSync(file).size} bytes`);
    return true;
  }
  console.log('  ! Missing from the working tree.');
  return false;
}

function printNextCommands(db = DEFAULT_DB) {
  console.log('\nNext commands:');
  console.log(`  1. node scripts/setup-remote-vault-cloudflare.mjs --generate-pepper`);
  console.log(`  2. npx wrangler@4 d1 create ${db}`);
  console.log(`  3. npx wrangler@4 d1 execute ${db} --remote --file ${MIGRATION_REL}`);
  console.log(`  4. npx wrangler@4 r2 bucket create ${R2_BUCKET}    # optional (large snapshots)`);
  console.log('  5. Cloudflare dashboard -> Pages project pharmasoins-git -> Settings ->');
  console.log('     Functions / Environment variables (Production):');
  console.log(`       REMOTE_VAULT_DB      -> ${db}  (D1 binding)`);
  console.log('       REMOTE_VAULT_PEPPER  -> <generated secret>  (encrypted)');
  console.log(`       REMOTE_VAULT_BUCKET  -> ${R2_BUCKET}  (R2 binding, optional)`);
  console.log('       RESEND_API_KEY       -> <secret>  (optional zero-PHI email alerts)');
  console.log('  6. Redeploy Pages, then re-run --check and confirm "configured":true.');
}

async function runCheck(opts) {
  console.log('Remote vault (Option A) status check');
  console.log(`  Repository: ${ROOT}`);
  await probeStatus(opts.origin);
  checkWranglerAuth();
  checkMigration();
  printNextCommands(opts.db);
  console.log('\nThis check never changes remote state.');
  return 0;
}

async function runApply(opts) {
  console.log('Remote vault (Option A) apply');
  console.log(`  Repository: ${ROOT}`);
  console.log(`  D1 database: ${opts.db}`);
  console.log(`  Migration: ${MIGRATION_REL}`);

  if (!fs.existsSync(path.join(ROOT, MIGRATION_REL))) {
    console.error(`\n! Missing migration file: ${MIGRATION_REL}`);
    console.error('  Merge the remote-vault branch first so the migration is present.');
    return 1;
  }

  if (!checkWranglerAuth()) {
    console.error('\n! Wrangler is not authenticated. Nothing was created.');
    console.error('  Run: npx wrangler@4 login');
    console.error('  Then re-run: node scripts/setup-remote-vault-cloudflare.mjs --apply');
    return 1;
  }

  console.log('\nCreating D1 database...');
  const create = runWrangler(['d1', 'create', opts.db], { timeout: 120_000, capture: true });
  const createOutput = `${create.stdout}\n${create.stderr}`.trim();
  if (createOutput) console.log(indent(createOutput));
  const alreadyExists = /already exists/i.test(createOutput);
  if (create.status !== 0 && !alreadyExists) {
    console.error(`\n! D1 create failed with exit code ${create.status}. Nothing was migrated.`);
    return 1;
  }
  console.log(alreadyExists
    ? `  = D1 database "${opts.db}" already exists; continuing.`
    : `  OK D1 database "${opts.db}" created.`);

  console.log('\nApplying migration...');
  const migrate = runWrangler(
    ['d1', 'execute', opts.db, '--remote', '--file', MIGRATION_REL],
    { timeout: 300_000, capture: false },
  );
  if (migrate.status !== 0) {
    console.error(`\n! Migration failed with exit code ${migrate.status}.`);
    return 1;
  }
  console.log('  OK Migration applied.');

  if (opts.withR2) {
    console.log('\nCreating R2 bucket...');
    const r2 = runWrangler(['r2', 'bucket', 'create', R2_BUCKET], { timeout: 120_000, capture: true });
    const r2Output = `${r2.stdout}\n${r2.stderr}`.trim();
    if (r2Output) console.log(indent(r2Output));
    if (r2.status !== 0 && !/already exists/i.test(r2Output)) {
      console.error(`\n! R2 bucket create failed with exit code ${r2.status}.`);
      return 1;
    }
    console.log('  OK R2 bucket ready.');
  }

  console.log('\nBindings checklist for the Pages project pharmasoins-git (Production):');
  console.log('  [ ] REMOTE_VAULT_DB      = D1 binding -> ' + opts.db);
  console.log('  [ ] REMOTE_VAULT_PEPPER  = encrypted secret from --generate-pepper');
  if (opts.withR2) console.log('  [ ] REMOTE_VAULT_BUCKET  = R2 binding -> ' + R2_BUCKET);
  else console.log('  [ ] REMOTE_VAULT_BUCKET  = optional R2 binding -> ' + R2_BUCKET);
  console.log('  [ ] RESEND_API_KEY       = optional zero-PHI email alerts');
  console.log('\nThen trigger a fresh Pages deployment and verify:');
  console.log('  curl -s https://pharmasoins.ca/api/remote-vault/status');
  console.log('  # {"ok":true,"configured":true,"authenticated":false}');
  console.log('\nSecret values are never printed by this script.');
  return 0;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.mode === 'help') {
    usage();
    return 0;
  }
  if (opts.mode === 'generate-pepper') {
    console.log(crypto.randomBytes(32).toString('base64url'));
    return 0;
  }
  if (opts.mode === 'apply') return runApply(opts);
  return runCheck(opts);
}

main()
  .then((code) => { process.exitCode = code; })
  .catch((err) => {
    console.error(`setup-remote-vault: ${err?.message || err}`);
    process.exitCode = 1;
  });
