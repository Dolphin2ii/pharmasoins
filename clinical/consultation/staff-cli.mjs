#!/usr/bin/env node
// Local-only staff procedures. Run by the pharmacy's OS administrator on the pharmacy server; there is
// no HTTP or relay route that performs them. Secrets are read from stdin (never argv, never a log) and
// the generated recovery credential is printed once to stdout for offline storage by the owner.
//
//   node clinical/consultation/staff-cli.mjs bootstrap --db <db> [--key-file <file>] --accounts <file> --pharmacy <id> --username <name>
//   node clinical/consultation/staff-cli.mjs issue-recovery --db <db> [--key-file <file>] --accounts <file> --pharmacy <id>
//   node clinical/consultation/staff-cli.mjs recover --db <db> [--key-file <file>] --accounts <file> --pharmacy <id> --username <name>
//   node clinical/consultation/staff-cli.mjs disable-mfa --db <db> [--key-file <file>] --accounts <file> --pharmacy <id> --username <name>
//   node clinical/consultation/staff-cli.mjs enroll-mfa --db <db> [--key-file <file>] --accounts <file> --pharmacy <id> --username <name>
//   node clinical/consultation/staff-cli.mjs enable-mfa --db <db> [--key-file <file>] --accounts <file> --pharmacy <id> --username <name>
import fs from 'node:fs';
import readline from 'node:readline';
import { ConsultationStore } from './store.mjs';
import { loadStaffAccounts, STAFF_FILE_VERSION } from './staff-accounts.mjs';
import { createStaffAuth } from './staff-auth.mjs';

const argv = process.argv.slice(2);
const command = argv[0];
const value = (flag) => {
  const index = argv.indexOf(flag);
  return index > 0 ? argv[index + 1] : null;
};
const required = (flag) => {
  const found = value(flag);
  if (!found) {
    console.error(`staff-cli: ${flag} is required`);
    process.exit(2);
  }
  return found;
};

// One stdin reader for the whole procedure: two independent readline interfaces would consume the
// buffered input of the first and leave the second waiting forever.
const rl = readline.createInterface({ input: process.stdin, terminal: false });
const queued = [];
const waiters = [];
rl.on('line', (line) => {
  const waiter = waiters.shift();
  if (waiter) waiter(line.trim());
  else queued.push(line.trim());
});
function ask(label) {
  process.stderr.write(`${label}: `);
  if (queued.length) return Promise.resolve(queued.shift());
  return new Promise((resolve) => waiters.push(resolve));
}

if (!command || !['bootstrap', 'issue-recovery', 'recover', 'disable-mfa', 'enroll-mfa', 'enable-mfa'].includes(command)) {
  console.error('staff-cli: command must be bootstrap, issue-recovery, recover, disable-mfa, enroll-mfa or enable-mfa');
  process.exit(2);
}
const databaseFile = required('--db');
const accountsFile = required('--accounts');
const pharmacyId = required('--pharmacy');
// An encrypted-at-rest database is opened only with its configured key file (never printed).
const keyFile = value('--key-file');
let dbEncryptionKey = null;
if (keyFile) {
  try { dbEncryptionKey = Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'base64'); } catch { dbEncryptionKey = null; }
  if (!dbEncryptionKey || dbEncryptionKey.length !== 32) {
    console.error('staff-cli: --key-file must hold a base64 32-byte key');
    process.exit(2);
  }
}
if (accountsFile && !fs.existsSync(accountsFile)) {
  console.error('staff-cli: accounts file unreadable');
  process.exit(2);
}
const staff = loadStaffAccounts(accountsFile);
if (staffFileVersion(accountsFile) !== STAFF_FILE_VERSION) {
  console.error('staff-cli: unsupported account snapshot version');
  process.exit(2);
}
const store = new ConsultationStore(databaseFile, { dbEncryptionKey });
const auth = createStaffAuth({ store, accounts: staff.accounts, verifyMiss: staff.verifyMiss });

function staffFileVersion(file) {
  try { return Number(JSON.parse(fs.readFileSync(file, 'utf8')).version); } catch { return NaN; }
}

try {
  if (command === 'bootstrap') {
    const username = required('--username');
    const password = await ask('New local password');
    const result = auth.bootstrapPassword({ pharmacyId, username, password });
    console.log(result.ok ? 'staff-cli: local password set' : 'staff-cli: refused');
    process.exitCode = result.ok ? 0 : 1;
  } else if (command === 'issue-recovery') {
    const result = auth.issueRecovery({ pharmacyId });
    if (!result.ok) {
      console.error('staff-cli: refused');
      process.exitCode = 1;
    } else {
      // Printed once. Store it offline, outside the backup folder and outside any synced directory.
      console.log(`recovery-credential ${result.credential}`);
      console.error('staff-cli: recovery credential issued and printed once; previous credential is now invalid');
    }
  } else if (command === 'enroll-mfa') {
    // Pre-enrollment from the pharmacy server, for an account that cannot use the staff app yet (for
    // example after a restore, or when a policy turns the second factor on before anyone enrolled).
    const username = required('--username');
    const result = auth.beginMfaSetup({ username });
    if (!result.ok) {
      console.error(`staff-cli: refused (${result.code})`);
      process.exitCode = 1;
    } else {
      // Printed once, exactly like the recovery credential: store the secret offline and delete the log.
      console.log(`otpauth ${result.otpauth}`);
      console.log(`secret ${result.secret}`);
      for (const code of result.backupCodes) console.log(`backup-code ${code}`);
      console.error('staff-cli: enrollment material printed once; enable it from the staff app or with enable-mfa');
    }
  } else if (command === 'enable-mfa') {
    const username = required('--username');
    const code = await ask('Authenticator code');
    const result = auth.enableMfa({ username, code });
    console.log(result.ok ? 'staff-cli: second factor enabled' : 'staff-cli: refused');
    process.exitCode = result.ok ? 0 : 1;
  } else if (command === 'disable-mfa') {
    // Lost authenticator and lost backup codes: the local operator removes the second factor. The
    // password and the owner recovery credential are untouched, and the reset is audited.
    const username = required('--username');
    const result = auth.resetMfa({ pharmacyId, username });
    console.log(result.ok ? 'staff-cli: second factor cleared' : 'staff-cli: refused');
    process.exitCode = result.ok ? 0 : 1;
  } else {
    const username = required('--username');
    const credential = await ask('Recovery credential');
    const password = await ask('New local password');
    const result = auth.recoverPassword({ pharmacyId, credential, username, password });
    console.log(result.ok ? 'staff-cli: password reset with owner recovery' : 'staff-cli: refused');
    process.exitCode = result.ok ? 0 : 1;
  }
} finally {
  store.close();
  rl.close();
}
