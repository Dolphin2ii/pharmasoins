import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assertCuratorDeployment } from '../scripts/review-queue.mjs';

test('curator deployment refuses mismatched installed or project override prompts before model execution', async t => {
  const dir = await fs.mkdtemp('/tmp/opencode/curator-deployment-');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const projectRoot = path.join(dir, 'project');
  const configHome = path.join(dir, 'config');
  const expected = path.join(projectRoot, 'prompts/aipharmagent-curator.md');
  const installed = path.join(configHome, 'opencode/agents/aipharmagent-curator.md');
  await fs.mkdir(path.dirname(expected), { recursive: true });
  await fs.mkdir(path.dirname(installed), { recursive: true });
  await fs.writeFile(expected, 'Synthetic prompt version A');
  await assert.rejects(assertCuratorDeployment({ projectRoot, configHome }), { code: 'ENOENT' });
  await fs.writeFile(installed, 'Synthetic prompt version B');
  await assert.rejects(assertCuratorDeployment({ projectRoot, configHome }), /differs from versioned/);
  await fs.copyFile(expected, installed);
  await assertCuratorDeployment({ projectRoot, configHome });
  const override = path.join(projectRoot, '.opencode/agents/aipharmagent-curator.md');
  await fs.mkdir(path.dirname(override), { recursive: true });
  await fs.writeFile(override, 'Synthetic override');
  await assert.rejects(assertCuratorDeployment({ projectRoot, configHome }), /overrides versioned/);
  await fs.copyFile(expected, override);
  await assertCuratorDeployment({ projectRoot, configHome });
});
