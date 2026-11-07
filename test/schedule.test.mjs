import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { stageTimeoutMs } from '../scripts/foundation-loop.mjs';

test('scheduled intake runs PL67 extraction and adaptive curator-driven collection every six hours', async () => {
  const service = await fs.readFile(new URL('../deploy/aipharmagent-ingest.service', import.meta.url), 'utf8');
  const timer = await fs.readFile(new URL('../deploy/aipharmagent-ingest.timer', import.meta.url), 'utf8');
  assert.match(timer, /^OnUnitInactiveSec=6h$/m);
  assert.match(timer, /^OnBootSec=10min$/m);
  assert.match(timer, /^Unit=aipharmagent-ingest\.service$/m);
  assert.match(timer, /^WantedBy=timers\.target$/m);
  assert.match(service, /^UMask=0077$/m);
  assert.match(service, /ExecStart=-.*flock -n .*scripts\/extract-pl67\.mjs$/m);
  assert.match(service, /ExecStart=.*flock -n .*scripts\/foundation-loop\.mjs$/m);
});

test('daily regression service uses synthetic tests without production credentials', async () => {
  const service = await fs.readFile(new URL('../deploy/aipharmagent-check.service', import.meta.url), 'utf8');
  const timer = await fs.readFile(new URL('../deploy/aipharmagent-check.timer', import.meta.url), 'utf8');
  assert.match(service, /^ExecStart=\/usr\/bin\/npm test$/m);
  assert.match(service, /^ExecStart=\/usr\/bin\/npm run check$/m);
  assert.doesNotMatch(service, /^EnvironmentFile=/m);
  assert.match(timer, /^OnUnitInactiveSec=24h$/m);
  assert.match(timer, /^Unit=aipharmagent-check\.service$/m);
});

test('service timeout exceeds all bounded foundation stages with input headroom', async () => {
  const service = await fs.readFile(new URL('../deploy/aipharmagent-ingest.service', import.meta.url), 'utf8');
  const match = /^TimeoutStartSec=(\d+)(h|min|s)$/m.exec(service);
  assert.ok(match);
  const budget = Number(match[1]) * ({ h: 3600000, min: 60000, s: 1000 })[match[2]];
  const scripts = ['discovery-feedback.mjs', 'collect.mjs', 'review-queue.mjs', 'prepare-review.mjs', 'prepare-review.mjs', 'promote-approved.mjs', 'discovery-feedback.mjs'];
  const foundationBudget = scripts.reduce((total, script) => total + stageTimeoutMs(script), 0);
  assert.ok(budget > foundationBudget + 30 * 60000, 'reserve at least 30 minutes for independent inputs');
});
