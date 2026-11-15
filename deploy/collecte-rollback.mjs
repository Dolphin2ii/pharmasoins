#!/usr/bin/env node
// Guarded rollback helper for the collecte test deployment. All validation runs before any
// mutation and again immediately before execution. It never uses a wildcard, never accepts an
// empty/missing deployment id, refuses unexpected runtime contents or symlinks, and refuses to
// restore nginx if the current file differs from the exact deployed content. The isolated test
// DB/state directory is preserved. Dry run is the default; `--execute` is required.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BASENAMES = {
  runtime: 'aipharmagent-collecte',
  envDir: 'aipharmagent-collecte',
  stateDir: 'aipharmagent-collecte',
  unitFile: 'aipharmagent-collecte.service',
  nginxCurrent: '6.conf',
  nginxBackup: '6.conf.original',
  nginxDeployed: '6.conf.deployed',
};
const MARKER = '.collecte-deployment-id';
const fail = (code, detail = '') => ({ ok: false, code, detail });
const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const lstat = (target) => {
  try { return fs.lstatSync(target); } catch { return null; }
};
const isRealDir = (target) => {
  const stat = lstat(target);
  return Boolean(stat?.isDirectory() && !stat.isSymbolicLink());
};
const isRealFile = (target) => {
  const stat = lstat(target);
  return Boolean(stat?.isFile() && !stat.isSymbolicLink());
};
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

function expectedPath(label, target) {
  if (typeof target !== 'string' || !path.isAbsolute(target)) return `${label}-path-invalid`;
  if (path.basename(target) !== BASENAMES[label]) return `${label}-path-invalid`;
  if (path.resolve(target) === path.parse(path.resolve(target)).root) return `${label}-path-invalid`;
  return null;
}

// Every ancestor component must be a real directory: a symlinked parent could escape the root.
function unsafeAncestor(root, target) {
  const base = path.resolve(root);
  const full = path.resolve(target);
  const relative = path.relative(base, full);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return true;
  const components = relative.split(path.sep).slice(0, -1);
  let current = base;
  for (const component of components) {
    current = path.join(current, component);
    const stat = lstat(current);
    if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) return true;
  }
  return false;
}

// The env directory is removed as a whole, so it must contain exactly the env file and the marker.
function inspectEnv(envDir) {
  const allowed = new Set(['env', MARKER]);
  for (const entry of fs.readdirSync(envDir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) return fail(`env-symlink:${entry.name}`);
    if (!allowed.has(entry.name)) return fail(`env-extra-content:${entry.name}`);
    if (!entry.isFile()) return fail(`env-special-file:${entry.name}`);
  }
  return { ok: true };
}

// The runtime tree must contain exactly the manifest's regular files plus the marker. Any symlink,
// special file, extra file or unlisted directory makes the rollback refuse instead of deleting.
function inspectRuntime(runtime, manifestFiles) {
  const expected = new Set(manifestFiles);
  const found = new Set();
  const dirs = [];
  const stack = [''];
  while (stack.length) {
    const relative = stack.pop();
    const absolute = relative ? path.join(runtime, relative) : runtime;
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      const child = relative ? path.join(relative, entry.name) : entry.name;
      if (child === MARKER) continue;
      if (entry.isSymbolicLink()) return fail(`runtime-symlink:${child}`);
      if (entry.isDirectory()) { dirs.push(child); stack.push(child); continue; }
      if (!entry.isFile()) return fail(`runtime-special-file:${child}`);
      if (!expected.has(child)) return fail(`runtime-extra-content:${child}`);
      found.add(child);
    }
  }
  for (const relative of expected) {
    if (!found.has(relative)) return fail(`runtime-file-missing:${relative}`);
  }
  dirs.sort((a, b) => b.split(path.sep).length - a.split(path.sep).length);
  return { ok: true, dirs: [...dirs.map((relative) => path.join(runtime, relative)), runtime] };
}

export function resolveBackup({ backupRoot, deploymentId } = {}) {
  if (typeof deploymentId !== 'string' || !UUID.test(deploymentId)) return fail('invalid-deployment-id');
  if (typeof backupRoot !== 'string' || !backupRoot) return fail('backup-root-required');
  let entries;
  try {
    entries = fs.readdirSync(backupRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('collecte-'))
      .map((entry) => path.join(backupRoot, entry.name));
  } catch { return fail('backup-root-unreadable'); }
  const matches = [];
  for (const directory of entries) {
    const marker = path.join(directory, 'deployment-id');
    if (!isRealFile(marker)) continue;
    if (fs.readFileSync(marker, 'utf8').trim() === deploymentId) matches.push(directory);
  }
  if (matches.length === 0) return fail('backup-not-found');
  if (matches.length > 1) return fail('ambiguous-backup');
  return { ok: true, backupDir: matches[0] };
}

export function validateRollback({
  backupDir, deploymentId, root = '/', paths = {}, serviceUser = 'aipharmagent-collecte',
} = {}) {
  if (typeof deploymentId !== 'string' || !UUID.test(deploymentId)) return fail('invalid-deployment-id');
  if (typeof backupDir !== 'string' || !backupDir) return fail('backup-dir-required');
  if (typeof root !== 'string' || !path.isAbsolute(root)) return fail('root-invalid');
  const resolved = {
    runtime: paths.runtime ?? path.join(root, 'opt/aipharmagent-collecte'),
    envDir: paths.envDir ?? path.join(root, 'etc/aipharmagent-collecte'),
    stateDir: paths.stateDir ?? path.join(root, 'var/lib/aipharmagent-collecte'),
    unitFile: paths.unitFile ?? path.join(root, 'etc/systemd/system/aipharmagent-collecte.service'),
    nginxCurrent: paths.nginxCurrent ?? path.join(root, 'root/npm/data/nginx/proxy_host/6.conf'),
    nginxBackup: paths.nginxBackup ?? path.join(backupDir, '6.conf.original'),
    nginxDeployed: paths.nginxDeployed ?? path.join(backupDir, '6.conf.deployed'),
  };
  for (const [label, target] of Object.entries(resolved)) {
    const invalid = expectedPath(label, target);
    if (invalid) return fail(invalid);
  }
  const { runtime, envDir, stateDir, unitFile, nginxCurrent, nginxBackup, nginxDeployed } = resolved;
  // The removal targets must be disjoint: no ancestor of one target may be deleted as another.
  const containment = [
    [runtime, stateDir], [envDir, stateDir], [runtime, envDir], [envDir, runtime],
    [runtime, unitFile], [envDir, unitFile],
  ];
  for (const [outer, inner] of containment) {
    if (path.resolve(inner).startsWith(`${path.resolve(outer)}${path.sep}`)) return fail('overlapping-targets');
  }
  if (!isRealDir(backupDir)) return fail('backup-dir-missing');
  const idFile = path.join(backupDir, 'deployment-id');
  if (!isRealFile(idFile)) return fail('backup-id-missing');
  const backupId = fs.readFileSync(idFile, 'utf8').trim();
  if (!UUID.test(backupId) || backupId !== deploymentId) return fail('backup-id-mismatch');
  const manifestFile = path.join(backupDir, 'manifest.json');
  if (!isRealFile(manifestFile)) return fail('manifest-missing');
  let manifest;
  try { manifest = readJson(manifestFile); } catch { return fail('manifest-invalid'); }
  if (manifest.deploymentId !== deploymentId) return fail('manifest-id-mismatch');
  if (manifest.serviceUser !== serviceUser) return fail('service-user-mismatch');
  if (!Number.isInteger(manifest.serviceUid) || !Number.isInteger(manifest.serviceGid)) return fail('manifest-service-ids');
  if (!manifest.runtimeFiles || typeof manifest.runtimeFiles !== 'object') return fail('manifest-runtime-files');
  const runtimeFiles = Object.entries(manifest.runtimeFiles);
  if (runtimeFiles.length === 0) return fail('manifest-runtime-files');
  for (const [label, target] of Object.entries(resolved)) {
    if (unsafeAncestor(root, target)) return fail(`path-ancestor-unsafe:${label}`);
  }

  for (const [target, label] of [[runtime, 'runtime'], [envDir, 'env-dir'], [stateDir, 'state-dir']]) {
    if (!isRealDir(target)) return fail(`${label}-missing`);
    const marker = path.join(target, MARKER);
    if (!isRealFile(marker)) return fail(`${label}-marker-missing`);
    if (fs.readFileSync(marker, 'utf8').trim() !== deploymentId) return fail(`${label}-marker-mismatch`);
  }
  const runtimeStat = fs.statSync(runtime);
  if (runtimeStat.uid !== 0 || runtimeStat.gid !== 0 || (runtimeStat.mode & 0o022) !== 0) return fail('runtime-ownership-or-mode');
  const envStat = fs.statSync(envDir);
  if (envStat.uid !== 0 || envStat.gid !== manifest.serviceGid || (envStat.mode & 0o027) !== 0) return fail('env-dir-ownership-or-mode');
  const envTree = inspectEnv(envDir);
  if (!envTree.ok) return envTree;
  const envFile = path.join(envDir, 'env');
  if (!isRealFile(envFile)) return fail('env-file-missing');
  const envFileStat = fs.statSync(envFile);
  if (envFileStat.uid !== 0 || envFileStat.gid !== manifest.serviceGid || (envFileStat.mode & 0o777) !== 0o640) return fail('env-file-ownership-or-mode');
  if (sha256(envFile) !== manifest.envSha256) return fail('env-file-changed');
  const stateStat = fs.statSync(stateDir);
  if (stateStat.uid !== manifest.serviceUid || stateStat.gid !== manifest.serviceGid || (stateStat.mode & 0o777) !== 0o700) return fail('state-ownership-or-mode');

  for (const [relative, expected] of runtimeFiles) {
    if (!relative || path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..') || relative === MARKER) {
      return fail('runtime-path-invalid');
    }
    if (!/^[0-9a-f]{64}$/.test(String(expected))) return fail(`runtime-hash-invalid:${relative}`);
  }
  const tree = inspectRuntime(runtime, Object.keys(manifest.runtimeFiles));
  if (!tree.ok) return tree;
  for (const [relative, expected] of runtimeFiles) {
    const target = path.resolve(runtime, relative);
    if (!target.startsWith(`${path.resolve(runtime)}${path.sep}`)) return fail('runtime-path-invalid');
    if (sha256(target) !== expected) return fail(`runtime-file-changed:${relative}`);
  }

  if (!isRealFile(unitFile)) return fail('unit-missing');
  const unitStat = fs.statSync(unitFile);
  if (unitStat.uid !== 0 || unitStat.gid !== 0 || (unitStat.mode & 0o777) !== 0o644) return fail('unit-ownership-or-mode');
  if (sha256(unitFile) !== manifest.unitSha256) return fail('unit-changed');

  for (const [file, expected, label] of [
    [nginxCurrent, manifest.nginxDeployedSha256, 'nginx-current'],
    [nginxBackup, manifest.nginxOriginalSha256, 'nginx-backup'],
    [nginxDeployed, manifest.nginxDeployedSha256, 'nginx-deployed-copy'],
  ]) {
    if (!isRealFile(file)) return fail(`${label}-missing`);
    if (sha256(file) !== expected) return fail(label === 'nginx-current' ? 'nginx-intervening-edits-preserved' : `${label}-changed`);
  }

  return {
    ok: true,
    plan: {
      deploymentId,
      service: 'aipharmagent-collecte.service',
      restoreNginx: { from: nginxBackup, to: nginxCurrent, deployedCopy: nginxDeployed },
      removeFiles: [
        unitFile,
        envFile,
        path.join(envDir, MARKER),
        path.join(runtime, MARKER),
        ...runtimeFiles.map(([relative]) => path.resolve(runtime, relative)),
      ],
      removeDirs: [...tree.dirs, envDir],
      preserve: [stateDir],
    },
  };
}

// Child processes run with a fixed environment so an inherited variable cannot redirect the
// service manager, the docker CLI or the nginx binary used by the rollback.
const EXEC_ENV = { PATH: '/usr/bin:/bin', LC_ALL: 'C' };
const exec = (command, args, options) => execFileSync(command, args, { stdio: 'inherit', env: EXEC_ENV, ...options });

export function executeRollback(plan, options, runExec = exec) {
  const recheck = validateRollback(options);
  if (!recheck.ok) throw new Error(`rollback-revalidation-failed:${recheck.code}`);
  if (JSON.stringify(recheck.plan) !== JSON.stringify(plan)) throw new Error('rollback-revalidation-failed:changed');
  runExec('/usr/bin/systemctl', ['disable', '--now', plan.service]);
  fs.copyFileSync(plan.restoreNginx.from, plan.restoreNginx.to);
  try {
    runExec('/usr/bin/docker', ['exec', 'npm-app-1', 'nginx', '-t']);
  } catch (error) {
    // Fail closed: put the verified deployed content back and stop before deleting anything.
    fs.copyFileSync(plan.restoreNginx.deployedCopy, plan.restoreNginx.to);
    throw error;
  }
  runExec('/usr/bin/docker', ['exec', 'npm-app-1', 'nginx', '-s', 'reload']);
  for (const file of plan.removeFiles) fs.unlinkSync(file);
  for (const dir of plan.removeDirs) {
    if (fs.readdirSync(dir).length !== 0) throw new Error(`refused-non-empty-directory:${dir}`);
    fs.rmdirSync(dir);
  }
  runExec('/usr/bin/systemctl', ['daemon-reload']);
  console.log(`rollback complete; preserved: ${plan.preserve.join(', ')}`);
}

function main(argv) {
  const args = new Map();
  for (let index = 0; index < argv.length; index++) {
    const value = argv[index];
    if (!value.startsWith('--')) continue;
    const next = argv[index + 1] && !argv[index + 1].startsWith('--') ? argv[++index] : 'true';
    args.set(value.slice(2), next);
  }
  const deploymentId = args.get('deployment-id');
  let backupDir = args.get('backup-dir');
  if (!backupDir && args.get('backup-root')) {
    const resolved = resolveBackup({ backupRoot: args.get('backup-root'), deploymentId });
    if (!resolved.ok) { console.error(`refused: ${resolved.code}`); process.exit(2); }
    backupDir = resolved.backupDir;
  }
  const options = {
    backupDir, deploymentId,
    root: args.get('root') ?? '/',
    paths: {
      runtime: args.get('runtime'),
      envDir: args.get('env-dir'),
      stateDir: args.get('state-dir'),
      unitFile: args.get('unit'),
      nginxCurrent: args.get('nginx-current'),
      nginxBackup: args.get('nginx-backup'),
      nginxDeployed: args.get('nginx-deployed'),
    },
  };
  const result = validateRollback(options);
  if (!result.ok) { console.error(`refused: ${result.code}${result.detail ? ` ${result.detail}` : ''}`); process.exit(2); }
  console.log(JSON.stringify(result.plan, null, 2));
  if (args.get('execute') === 'true') {
    try {
      executeRollback(result.plan, options);
    } catch (error) {
      console.error(`rollback failed: ${error.message}`);
      process.exit(3);
    }
  }
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));
