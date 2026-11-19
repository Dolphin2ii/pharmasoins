import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { validateRollback, resolveBackup, executeRollback } from '../deploy/collecte-rollback.mjs';

const ID = '7f6c1a2b-3d4e-4f50-8a9b-0c1d2e3f4a5b';
const OTHER = '11111111-2222-4333-8444-555555555555';
const sha = (value) => createHash('sha256').update(value).digest('hex');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'collecte-rollback-'));
  const backupDir = path.join(root, 'backup');
  const runtime = path.join(root, 'opt/aipharmagent-collecte');
  const envDir = path.join(root, 'etc/aipharmagent-collecte');
  const stateDir = path.join(root, 'var/lib/aipharmagent-collecte');
  const unitFile = path.join(root, 'etc/systemd/system/aipharmagent-collecte.service');
  const nginxCurrent = path.join(root, 'nginx/6.conf');
  const nginxBackup = path.join(backupDir, '6.conf.original');
  const nginxDeployed = path.join(backupDir, '6.conf.deployed');
  for (const dir of [backupDir, runtime, path.join(runtime, 'clinical'), envDir, stateDir, path.dirname(unitFile), path.dirname(nginxCurrent)]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const original = 'server { listen 80; }\n';
  const deployed = `${original}  location /collecte/ { proxy_pass http://127.0.0.1:27134; }\n`;
  const runtimeFile = path.join(runtime, 'clinical/collecte-server.mjs');
  fs.writeFileSync(runtimeFile, 'export const test = true;\n');
  fs.writeFileSync(path.join(runtime, '.collecte-deployment-id'), `${ID}\n`);
  fs.writeFileSync(path.join(envDir, '.collecte-deployment-id'), `${ID}\n`);
  fs.writeFileSync(path.join(stateDir, '.collecte-deployment-id'), `${ID}\n`);
  const envFile = path.join(envDir, 'env');
  fs.writeFileSync(envFile, 'AIPHARM_COLLECTE_STAFF_HASH=x\nAIPHARM_COLLECTE_SESSION_SECRET=y\n');
  fs.chmodSync(envFile, 0o640);
  fs.chmodSync(envDir, 0o750);
  fs.chmodSync(stateDir, 0o700);
  fs.chmodSync(runtime, 0o755);
  fs.writeFileSync(unitFile, '[Service]\nUser=aipharmagent-collecte\n');
  fs.chmodSync(unitFile, 0o644);
  fs.writeFileSync(nginxCurrent, deployed);
  fs.writeFileSync(nginxBackup, original);
  fs.writeFileSync(nginxDeployed, deployed);
  fs.writeFileSync(path.join(backupDir, 'deployment-id'), `${ID}\n`);
  const manifest = {
    deploymentId: ID,
    serviceUser: 'aipharmagent-collecte',
    serviceUid: 0,
    serviceGid: 0,
    unitSha256: sha(fs.readFileSync(unitFile)),
    envSha256: sha(fs.readFileSync(envFile)),
    nginxOriginalSha256: sha(original),
    nginxDeployedSha256: sha(deployed),
    runtimeFiles: { 'clinical/collecte-server.mjs': sha(fs.readFileSync(runtimeFile)) },
  };
  fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest));
  const paths = { runtime, envDir, stateDir, unitFile, nginxCurrent, nginxBackup, nginxDeployed };
  return { root, backupDir, paths, manifest, runtimeFile, envFile, unitFile, nginxCurrent, nginxDeployed };
}

function validate(f, override = {}) {
  return validateRollback({
    backupDir: f.backupDir, deploymentId: ID, paths: f.paths,
    serviceUser: 'aipharmagent-collecte', ...override,
  });
}

test('validated rollback plan removes only the verified owned entries and preserves state', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const result = validate(f);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.plan.removeFiles, [
    f.paths.unitFile,
    f.envFile,
    path.join(f.paths.envDir, '.collecte-deployment-id'),
    path.join(f.paths.runtime, '.collecte-deployment-id'),
    f.runtimeFile,
  ]);
  assert.deepEqual(result.plan.removeDirs, [path.join(f.paths.runtime, 'clinical'), f.paths.runtime, f.paths.envDir]);
  assert.deepEqual(result.plan.preserve, [f.paths.stateDir]);
  assert.equal(result.plan.restoreNginx.from, f.paths.nginxBackup);
});

test('rollback refuses empty, missing, invalid and mismatched deployment identities', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  assert.equal(validateRollback({ backupDir: f.backupDir, deploymentId: '', paths: f.paths }).code, 'invalid-deployment-id');
  assert.equal(validateRollback({ backupDir: f.backupDir, deploymentId: OTHER, paths: f.paths }).code, 'backup-id-mismatch');
  assert.equal(validateRollback({ deploymentId: ID, paths: f.paths }).code, 'backup-dir-required');
});

test('rollback refuses missing/mismatched markers and changed runtime/env/unit content', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(f.paths.runtime, '.collecte-deployment-id'), `${OTHER}\n`);
  assert.equal(validate(f).code, 'runtime-marker-mismatch');

  const g = fixture();
  t.after(() => fs.rmSync(g.root, { recursive: true, force: true }));
  fs.chmodSync(g.envFile, 0o644);
  assert.equal(validate(g).code, 'env-file-ownership-or-mode');

  const h = fixture();
  t.after(() => fs.rmSync(h.root, { recursive: true, force: true }));
  fs.writeFileSync(h.runtimeFile, 'tampered\n');
  assert.equal(validate(h).code, 'runtime-file-changed:clinical/collecte-server.mjs');

  const i = fixture();
  t.after(() => fs.rmSync(i.root, { recursive: true, force: true }));
  fs.writeFileSync(i.unitFile, '[Service]\nUser=other\n');
  assert.equal(validate(i).code, 'unit-changed');

  const j = fixture();
  t.after(() => fs.rmSync(j.root, { recursive: true, force: true }));
  fs.writeFileSync(j.envFile, 'AIPHARM_COLLECTE_STAFF_HASH=changed\n');
  assert.equal(validate(j).code, 'env-file-changed');
});

test('rollback refuses extra runtime contents instead of deleting them', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const extra = path.join(f.paths.runtime, 'clinical/added-after-manifest.mjs');
  fs.writeFileSync(extra, 'export const added = true;\n');
  const result = validate(f);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'runtime-extra-content:clinical/added-after-manifest.mjs');
  assert.equal(fs.existsSync(extra), true);
  assert.equal(fs.existsSync(f.runtimeFile), true);
});

test('rollback refuses runtime symlinks and symlinked ancestors instead of following them', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const outside = path.join(f.root, 'outside');
  fs.mkdirSync(path.join(outside, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'nested/payload.mjs'), 'export const payload = true;\n');
  const link = path.join(f.paths.runtime, 'bin');
  fs.symlinkSync(path.join(outside, 'nested'), link, 'dir');
  assert.equal(validate(f).code, 'runtime-symlink:bin');
  fs.rmSync(link);

  const g = fixture();
  t.after(() => fs.rmSync(g.root, { recursive: true, force: true }));
  const moved = path.join(g.root, 'moved-opt/aipharmagent-collecte');
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.renameSync(g.paths.runtime, moved);
  fs.rmdirSync(path.join(g.root, 'opt'));
  fs.symlinkSync(path.dirname(moved), path.join(g.root, 'opt'), 'dir');
  assert.equal(validate(g).code, 'path-ancestor-unsafe:runtime');
});

test('rollback refuses path traversal, escaping targets and overlapping destinations', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const manifest = { ...f.manifest, runtimeFiles: { '../escape.mjs': sha('x') } };
  fs.writeFileSync(path.join(f.backupDir, 'manifest.json'), JSON.stringify(manifest));
  assert.equal(validate(f).code, 'runtime-path-invalid');

  const g = fixture();
  t.after(() => fs.rmSync(g.root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(g.backupDir, 'manifest.json'),
    JSON.stringify({ ...g.manifest, runtimeFiles: { '/etc/passwd': sha('x') } }));
  assert.equal(validate(g).code, 'runtime-path-invalid');

  const h = fixture();
  t.after(() => fs.rmSync(h.root, { recursive: true, force: true }));
  assert.equal(validate(h, { paths: { ...h.paths, stateDir: path.join(h.paths.runtime, 'var/lib/aipharmagent-collecte') } }).code, 'overlapping-targets');
  assert.equal(validate(h, { paths: { ...h.paths, runtime: path.join(h.root, 'opt/other') } }).code, 'runtime-path-invalid');
  assert.equal(validate(h, { paths: { ...h.paths, unitFile: `${h.root}/etc/passwd` } }).code, 'unitFile-path-invalid');
});

test('rollback refuses extra env contents and mutations happen only after re-validation', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const options = {
    backupDir: f.backupDir, deploymentId: ID, paths: f.paths, serviceUser: 'aipharmagent-collecte',
  };
  const plan = validate(f).plan;
  const extra = path.join(f.paths.envDir, 'extra.env');
  fs.writeFileSync(extra, 'AIPHARM_EXTRA=x\n');
  assert.equal(validate(f).code, 'env-extra-content:extra.env');
  const calls = [];
  assert.throws(() => executeRollback(plan, options, (...args) => calls.push(args)), /rollback-revalidation-failed:env-extra-content/);
  assert.equal(calls.length, 0);
  assert.equal(fs.existsSync(extra), true);
  assert.equal(fs.existsSync(f.runtimeFile), true);
  assert.equal(fs.existsSync(f.unitFile), true);
  assert.equal(fs.existsSync(f.nginxCurrent), true);

  fs.rmSync(extra);
  fs.mkdirSync(path.join(f.paths.envDir, 'subdir'));
  assert.equal(validate(f).code, 'env-extra-content:subdir');
  fs.rmdirSync(path.join(f.paths.envDir, 'subdir'));
  fs.symlinkSync(f.envFile, path.join(f.paths.envDir, 'link.env'));
  assert.equal(validate(f).code, 'env-symlink:link.env');
  fs.rmSync(path.join(f.paths.envDir, 'link.env'));
  assert.equal(validate(f).ok, true);
});

test('rollback refuses to overwrite intervening nginx edits', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  fs.writeFileSync(f.nginxCurrent, 'server { listen 80; # intervening edit\n}\n');
  const result = validate(f);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'nginx-intervening-edits-preserved');
  assert.match(fs.readFileSync(f.nginxCurrent, 'utf8'), /intervening edit/);
});

test('the executable helper emits a dry-run plan and exits nonzero on intervened nginx edits', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const helper = new URL('../deploy/collecte-rollback.mjs', import.meta.url);
  const args = [
    helper.pathname, '--backup-dir', f.backupDir, '--deployment-id', ID,
    '--runtime', f.paths.runtime, '--env-dir', f.paths.envDir, '--state-dir', f.paths.stateDir,
    '--unit', f.paths.unitFile, '--nginx-current', f.paths.nginxCurrent,
    '--nginx-backup', f.paths.nginxBackup, '--nginx-deployed', f.paths.nginxDeployed,
  ];
  const plan = execFileSync(process.execPath, args, { encoding: 'utf8' });
  assert.match(plan, /"service": "aipharmagent-collecte.service"/);
  assert.match(plan, /"preserve"/);
  fs.writeFileSync(f.nginxCurrent, 'server { # changed\n}\n');
  const refused = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /nginx-intervening-edits-preserved/);
});

test('a staged copy of the real dependency tree passes only after .bin symlinks are removed', (t) => {
  const source = new URL('../node_modules/', import.meta.url).pathname;
  const clinical = new URL('../clinical/', import.meta.url).pathname;
  const links = [];
  const walkSource = (dir, base = '') => {
    for (const entry of fs.readdirSync(path.join(dir, base), { withFileTypes: true })) {
      const relative = path.join(base, entry.name);
      if (entry.isSymbolicLink()) links.push(relative);
      else if (entry.isDirectory()) walkSource(dir, relative);
    }
  };
  walkSource(source);
  assert.ok(links.length > 0);
  assert.ok(links.every((link) => link.startsWith('.bin/')), links.join(','));
  assert.ok(links.includes('.bin/node-which'));

  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const stagedRuntime = f.paths.runtime;
  fs.rmSync(stagedRuntime, { recursive: true, force: true });
  fs.mkdirSync(stagedRuntime, { recursive: true });
  fs.mkdirSync(path.join(stagedRuntime, 'clinical'), { recursive: true });
  fs.cpSync(source, path.join(stagedRuntime, 'node_modules'), { recursive: true, verbatimSymlinks: true });
  for (const name of ['identity.mjs', 'qr.mjs', 'collecte-schema.mjs', 'i18n.mjs', 'collecte-store.mjs', 'collecte.mjs', 'collecte-http.mjs', 'collecte-server.mjs']) {
    fs.copyFileSync(path.join(clinical, name), path.join(stagedRuntime, 'clinical', name));
  }
  fs.chmodSync(stagedRuntime, 0o755);
  fs.writeFileSync(path.join(stagedRuntime, '.collecte-deployment-id'), `${ID}\n`);

  const files = {};
  const walk = (base = '') => {
    for (const entry of fs.readdirSync(path.join(stagedRuntime, base), { withFileTypes: true })) {
      const relative = base ? path.join(base, entry.name) : entry.name;
      if (relative === '.collecte-deployment-id') continue;
      if (entry.isDirectory()) { walk(relative); continue; }
      if (entry.isSymbolicLink()) continue;
      files[relative] = sha(fs.readFileSync(path.join(stagedRuntime, relative)));
    }
  };
  walk();
  const withLinks = { ...f.manifest, runtimeFiles: files };
  fs.writeFileSync(path.join(f.backupDir, 'manifest.json'), JSON.stringify(withLinks));
  assert.match(validate(f).code, /^runtime-symlink:node_modules\/\.bin\//);

  fs.rmSync(path.join(stagedRuntime, 'node_modules/.bin'), { recursive: true, force: true });
  const cleaned = { ...f.manifest, runtimeFiles: files };
  fs.writeFileSync(path.join(f.backupDir, 'manifest.json'), JSON.stringify(cleaned));
  const result = validate(f);
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  assert.ok(result.plan.removeFiles.length > 100);
  assert.equal(result.plan.removeDirs.at(-2), stagedRuntime);
});

test('backup discovery refuses ambiguous matching identities', (t) => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const backupRoot = path.join(f.root, 'backups');
  fs.mkdirSync(backupRoot, { recursive: true });
  const first = path.join(backupRoot, 'collecte-a');
  const second = path.join(backupRoot, 'collecte-b');
  fs.cpSync(f.backupDir, first, { recursive: true });
  fs.cpSync(f.backupDir, second, { recursive: true });
  assert.equal(resolveBackup({ backupRoot, deploymentId: ID }).code, 'ambiguous-backup');
  assert.equal(resolveBackup({ backupRoot, deploymentId: OTHER }).code, 'backup-not-found');
  fs.rmSync(second, { recursive: true, force: true });
  assert.equal(resolveBackup({ backupRoot, deploymentId: ID }).ok, true);
});
