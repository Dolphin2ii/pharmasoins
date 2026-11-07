import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, renameSync, lstatSync } from 'node:fs';
import path from 'node:path';

// Each project owns its own copy and ledger; never share credentials or prompts.
export function scheduledSession({ directory, agent, model, job = agent, denyTools = true, invoke = spawnSync }) {
  const reportDir = path.join(directory, 'data/automation');
  mkdirSync(reportDir, { recursive: true, mode: 0o700 });
  if (!lstatSync(reportDir).isDirectory() || lstatSync(reportDir).isSymbolicLink()) throw new Error('Unsafe automation report directory');
  const body = {
    title: `${job} scheduled run`, agent, location: { directory },
    model: { providerID: model.slice(0, model.indexOf('/')), id: model.slice(model.indexOf('/') + 1).split('#')[0], ...(model.includes('#') ? { variant: model.split('#')[1] } : {}) },
    metadata: { openchamber: { kind: 'scheduled' }, automation: { job, owner: 'systemd', version: 1 } },
    ...(denyTools ? { permissions: [{ action: '*', resource: '*', effect: 'deny' }] } : {}),
  };
  const result = invoke('opencode', ['api', 'post', '/api/session', '--data', JSON.stringify(body)], { cwd: directory, encoding: 'utf8', timeout: 15000, maxBuffer: 65536 });
  if (result.status !== 0) throw new Error('Scheduled session creation failed');
  const session = JSON.parse(result.stdout).data;
  if (!session?.id || session.metadata?.openchamber?.kind !== 'scheduled' || session.location?.directory !== directory) throw new Error('Scheduled session ownership not confirmed');
  const ledger = path.join(reportDir, 'sessions.json');
  let records = [];
  try {
    const info = lstatSync(ledger);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 262144) throw new Error('Unsafe automation ledger');
    records = JSON.parse(readFileSync(ledger, 'utf8'));
    if (!Array.isArray(records)) throw new Error('Invalid automation ledger');
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  records.push({ sessionID: session.id, job, model, createdAt: Date.now() });
  const pending = `${ledger}.${process.pid}.tmp`;
  writeFileSync(pending, JSON.stringify(records.slice(-200)) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(pending, ledger);
  return session.id;
}

export function finishScheduledSession(sessionID, directory, invoke = spawnSync) {
  for (const [method, route, body] of [['post', `/api/session/${sessionID}/interrupt`, {}], ['patch', `/api/session/${sessionID}`, { archived: true }]]) {
    const result = invoke('opencode', ['api', method, route, '--data', JSON.stringify(body)], { cwd: directory, timeout: 15000, encoding: 'utf8', maxBuffer: 65536 });
    if (result.status !== 0) console.error('Scheduled session cleanup failed; inspect private automation ledger');
  }
}
