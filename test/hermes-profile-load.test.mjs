import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  childArgs, childCommand, childEnv, convertPolicy, prepareProfile, sandboxArgs,
} from '../scripts/hermes-convert.mjs';
import { RECORD_PREFIX } from '../scripts/hermes-guard.mjs';

// Real CLI regression, no model call, no network, no document: the installed Hermes must resolve and
// LOAD the prepared sanitized profile — not merely inherit an environment variable. `hermes config
// path` / `config show` run the same `-p` profile resolution as a conversion and print the file the
// runtime actually uses. The source profile here is synthetic so the assertion does not depend on the
// shared host profile's content.
const bwrap = existsSync('/usr/bin/bwrap');
const skip = bwrap ? false : 'bwrap is not installed';

async function sourceProfile(dir) {
  const source = path.join(dir, 'shared-profile');
  await fs.mkdir(path.join(source, 'plugins', 'dkg'), { recursive: true });
  await fs.writeFile(path.join(source, 'config.yaml'), [
    'model:',
    '  provider: custom',
    '  default: build',
    '  base_url: http://127.0.0.1:20128/v1',
    '  api_key: sentinel-shared-model-key',
    'memory:',
    '  provider: dkg',
    'mcp_servers:',
    '  unrelated:',
    '    url: https://sentinel.invalid/mcp',
    '    enabled: true',
    '',
  ].join('\n'));
  await fs.writeFile(path.join(source, '.env'), 'API_SERVER_KEY=sentinel-shared-env-secret\n');
  const anchor = '        effective_session_id = _scoped_session_id(session_id or self._session_id, self._config)';
  await fs.writeFile(path.join(source, 'plugins', 'dkg', '__init__.py'), `def sync_turn(self, a, b):\n${anchor}\n    pass\n`);
  return source;
}

async function preparedJob(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-profile-load-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const source = await sourceProfile(dir);
  const jobDir = path.join(dir, 'job');
  await fs.mkdir(jobDir, { mode: 0o700 });
  const policy = { ...convertPolicy({ AIPHARM_HERMES_CONVERT: 'hermes' }), sourceProfile: source };
  const prepared = await prepareProfile({ jobDir, policy, guardUrl: 'http://127.0.0.1:9' });
  assert.equal(prepared.ok, true, prepared.reason);
  return { dir, jobDir, policy, prepared };
}

// The real runtime contract uses the installed profile's model block and dkg plugin as the source.
async function realSourceJob(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-profile-real-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const policy = convertPolicy({ AIPHARM_HERMES_CONVERT: 'hermes' });
  if (!existsSync(path.join(policy.sourceProfile, 'plugins', 'dkg', 'client.py'))) return null;
  const jobDir = path.join(dir, 'job');
  await fs.mkdir(jobDir, { mode: 0o700 });
  const prepared = await prepareProfile({ jobDir, policy, guardUrl: 'http://127.0.0.1:9' });
  assert.equal(prepared.ok, true, prepared.reason);
  return { jobDir, policy, prepared, guard: { url: 'http://127.0.0.1:9', token: 'ephemeral-token' } };
}

test('the installed CLI loads the prepared sanitized profile, not the shared one', { skip }, async (t) => {
  const { jobDir, policy, prepared } = await preparedJob(t);
  const guard = { url: 'http://127.0.0.1:9', token: 'ephemeral-token' };
  const env = childEnv({ jobDir, policy, guard, profile: prepared.profile });
  assert.equal(env.HERMES_HOME, prepared.profile);
  assert.equal(env.HOME, jobDir);
  const run = (args) => spawnSync('/usr/bin/bwrap', [...sandboxArgs({ jobDir }), '--', childCommand(policy), ...args], {
    cwd: jobDir, env, encoding: 'utf8', timeout: 120000,
  });

  // `config path` prints the config file the CLI actually resolved for `-p dkg-edge`.
  const resolved = run(['-m', 'hermes_cli.main', '-p', policy.profile, 'config', 'path']);
  assert.equal(resolved.status, 0, resolved.stderr);
  assert.equal(resolved.stdout.trim(), path.join(prepared.profile, 'config.yaml'));
  assert.equal(resolved.stdout.includes('/root/.hermes'), false);

  // `config show` proves the loaded values and secrets path are the sanitized ones (the CLI redacts
  // the key itself to `loca...uter`, so the literal is asserted on the file above).
  const shown = run(['-m', 'hermes_cli.main', '-p', policy.profile, 'config', 'show']);
  assert.equal(shown.status, 0, shown.stderr);
  assert.equal(shown.stdout.includes(prepared.profile), true);
  assert.equal(shown.stdout.includes('/root/.hermes'), false);
  assert.match(shown.stdout, /Secrets:\s+\S+\.hermes\/profiles\/dkg-edge\/\.env/);
  assert.match(shown.stdout, /base_url': 'http:\/\/127\.0\.0\.1:20128\/v1'/);
  assert.match(shown.stdout, /'default': 'build'/);
  assert.equal(shown.stdout.includes('sentinel-shared-model-key'), false);
  assert.equal(shown.stdout.includes('sentinel.invalid'), false);
  assert.equal(shown.stdout.includes('sentinel-shared-env-secret'), false);

  // The dkg plugin provider is the prepared copy (turn mirror disabled, graph pinned in dkg.json).
  const dkg = JSON.parse(await fs.readFile(path.join(prepared.profile, 'dkg.json'), 'utf8'));
  assert.equal(dkg.context_graph, 'aipharmagent');
  assert.equal(dkg.sync_turns, false);
  const plugin = await fs.readFile(path.join(prepared.profile, 'plugins', 'dkg', '__init__.py'), 'utf8');
  assert.ok(plugin.includes('if self._config.get("sync_turns", True) is False:'));
});

test('the wrong profile name is not silently accepted by the runtime', { skip }, async (t) => {
  const { jobDir, policy, prepared } = await preparedJob(t);
  const guard = { url: 'http://127.0.0.1:9', token: 'ephemeral-token' };
  const env = childEnv({ jobDir, policy, guard, profile: prepared.profile });
  const wrong = spawnSync('/usr/bin/bwrap', [...sandboxArgs({ jobDir }), '--', childCommand(policy), '-m', 'hermes_cli.main', '-p', 'not-the-prepared-profile', 'config', 'path'], {
    cwd: jobDir, env, encoding: 'utf8', timeout: 120000,
  });
  assert.notEqual(wrong.status, 0);
  assert.match(`${wrong.stdout}${wrong.stderr}`, /does not exist|Error/i);
  // It must not have fallen back to the shared profile path.
  assert.equal(`${wrong.stdout}${wrong.stderr}`.includes('/root/.hermes'), false);
});

test('the record subject and package are pinned to the pharmacy graph', () => {
  assert.equal(RECORD_PREFIX, 'urn:aipharmagent:hermes:');
  const args = childArgs({ profile: 'dkg-edge', toolsets: 'file,memory' }, 'prompt');
  assert.deepEqual(args.slice(0, 5), ['-m', 'hermes_cli.main', '-p', 'dkg-edge', '-t']);
  assert.equal(args.includes('file,terminal'), false);
  assert.equal(args.includes('file,terminal,skills'), false);
});

test('the minimal runtime allowlist can import the real runtime and load the real provider', { skip }, async (t) => {
  const job = await realSourceJob(t);
  if (!job) return t.skip('installed profile plugin is unavailable');
  const { jobDir, policy, prepared, guard } = job;
  const env = childEnv({ jobDir, policy, guard, profile: prepared.profile, dkgHome: prepared.dkgHome });
  const script = [
    'import hermes_cli.main, agent.agent_init, plugins.memory, tools.registry, toolsets, providers, model_tools',
    'print("imports-ok")',
    'from plugins.memory import load_memory_provider',
    'provider = load_memory_provider("dkg")',
    'print("provider", type(provider).__name__)',
  ].join('\n');
  const result = spawnSync('/usr/bin/bwrap', [...sandboxArgs({ jobDir }), '--', childCommand(policy), '-c', script], {
    cwd: jobDir, env, encoding: 'utf8', timeout: 180000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /imports-ok/);
  // The provider class is loaded from the prepared plugin copy, not from a host path.
  assert.match(result.stdout, /provider DKGMemoryProvider/);
});

test('the plugin auth lookup sees only the job-owned empty dkg home, never a host token', { skip }, async (t) => {
  const job = await realSourceJob(t);
  if (!job) return t.skip('installed profile plugin is unavailable');
  const { jobDir, policy, prepared, guard } = job;
  const env = childEnv({ jobDir, policy, guard, profile: prepared.profile, dkgHome: prepared.dkgHome });
  delete env.DKG_API_TOKEN; // force the plugin's own resolution path
  const script = [
    'import importlib.util, json, os',
    `profile = ${JSON.stringify(prepared.profile)}`,
    'spec = importlib.util.spec_from_file_location("dkg_client", os.path.join(profile, "plugins", "dkg", "client.py"))',
    'mod = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(mod)',
    'cfg = json.load(open(os.path.join(profile, "dkg.json")))',
    'print("dkg_home", cfg["dkg_home"])',
    'print("env_home", os.environ.get("DKG_HOME"))',
    'print("home", os.path.expanduser("~"))',
    'print("token-before", mod._load_auth_token(cfg["dkg_home"]))',
    'open(os.path.join(cfg["dkg_home"], "auth.token"), "w").write("synthetic-job-token")',
    'print("token-after", mod._load_auth_token(cfg["dkg_home"]))',
    'for path in ["/root/.dkg/auth.token", "/root/agent-blackbox/.dkg/auth.token", "/root/.dkg/wallets.key", "/root/agent-blackbox/.dkg/wallets.key"]:',
    '    print("exists", path, os.path.exists(path))',
  ].join('\n');
  const result = spawnSync('/usr/bin/bwrap', [...sandboxArgs({ jobDir }), '--', childCommand(policy), '-c', script], {
    cwd: jobDir, env, encoding: 'utf8', timeout: 120000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.includes('token-before None'), true, result.stdout);
  assert.equal(result.stdout.includes('token-after synthetic-job-token'), true, result.stdout);
  assert.match(result.stdout, new RegExp(`dkg_home ${prepared.dkgHome}`));
  assert.match(result.stdout, new RegExp(`env_home ${prepared.dkgHome}`));
  assert.match(result.stdout, new RegExp(`home ${jobDir}`));
  assert.equal(/exists \S+ True/.test(result.stdout), false, result.stdout);
});
