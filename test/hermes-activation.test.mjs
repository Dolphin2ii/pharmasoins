import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runCycle, STAGES } from '../scripts/foundation-cycle.mjs';
import { collect } from '../scripts/collect.mjs';
import { HermesGateRefusal } from '../scripts/hermes-ingest.mjs';
import { runVault } from '../scripts/vault.mjs';
import { stageReclamacie } from '../scripts/reclamacie-sources.mjs';

const repo = path.resolve(import.meta.dirname, '..');
const sha = (value) => createHash('sha256').update(value).digest('hex');

const begin = async () => ({ cycleId: 'test-cycle', max: 1 });
const beginFails = async () => { throw Object.assign(new Error('readonly'), { reason: 'budget-begin-failed' }); };

test('the cycle runs exactly the unit stages under their own locks and only foundation is fatal', async () => {
  const seen = [];
  const ok = async (stage) => { seen.push(stage); return { name: stage.name, ok: true, code: 0 }; };
  const completed = await runCycle({ run: ok, begin });
  assert.equal(completed.status, 'completed');
  assert.deepEqual(seen.map((stage) => stage.name), ['vault', 'extract-pl67', 'reclamacie-sources', 'foundation-loop']);
  assert.deepEqual(seen.map((stage) => stage.lock), ['aipharmagent-vault', 'aipharmagent-pl67', 'aipharmagent-reclamacie', 'aipharmagent-foundation']);
  assert.deepEqual(seen[0].args, ['--limit=10']);
  assert.deepEqual(seen[2].args, ['--stage', '--limit=9']);
  assert.deepEqual(seen.map((stage) => stage.fatal), [false, false, false, true]);

  // A tolerated stage failure is reported as degraded and the remaining stages still run.
  const partial = [];
  const degraded = await runCycle({
    run: async (stage) => { partial.push(stage.name); return { name: stage.name, ok: stage.name !== 'extract-pl67', code: stage.name === 'extract-pl67' ? 1 : 0 }; },
    begin,
  });
  assert.equal(degraded.status, 'degraded');
  assert.deepEqual(partial, ['vault', 'extract-pl67', 'reclamacie-sources', 'foundation-loop']);

  const fatal = await runCycle({ begin, run: async (stage) => ({ name: stage.name, ok: stage.name !== 'foundation-loop', code: stage.name === 'foundation-loop' ? 1 : 0 }) });
  assert.equal(fatal.status, 'failed');
  assert.equal(fatal.stages.at(-1).ok, false);
  assert.equal(STAGES.length, 4);
});

test('a cycle whose budget cannot start still runs the stages in deferral mode', async () => {
  const seen = [];
  const summary = await runCycle({ begin: beginFails, run: async (stage) => { seen.push(stage.name); return { name: stage.name, ok: true, code: 0 }; } });
  assert.deepEqual(seen, ['vault', 'extract-pl67', 'reclamacie-sources', 'foundation-loop']);
  assert.equal(summary.budget.error, 'budget-begin-failed');
  assert.equal(summary.status, 'completed');
});

test('the versioned and live unit stay fail-closed and cover the same four inputs', () => {
  const unit = readFileSync(path.join(repo, 'deploy/aipharmagent-ingest.service'), 'utf8');
  assert.match(unit, /^Environment=AIPHARM_HERMES_CONVERT=hermes$/m);
  assert.equal(/^Environment=AIPHARM_HERMES_CONVERT=off$/m.test(unit), false);
  assert.match(unit, /Environment=AIPHARM_HERMES_MAX_PER_RUN=2/);
  // The cycle owns one budget across the four independent ExecStart processes.
  assert.match(unit, /^ExecStart=-?\/usr\/bin\/node [^\n]*scripts\/hermes-budget\.mjs --begin$/m);
  assert.equal((unit.match(/^Environment=AIPHARM_HERMES_BUDGET=/m) || []).length, 0);
  for (const script of ['vault.mjs', 'extract-pl67.mjs', 'reclamacie-sources.mjs', 'foundation-loop.mjs']) {
    assert.match(unit, new RegExp(`ExecStart=?[^\\n]*${script.replace('.', '\\.')}`));
  }
  assert.equal(unit.includes('/root/aipharmagent/pipeline'), false);
});

test('the job wrapper enables the gate for the job only, while the un-scheduled unit stays fail-closed', () => {
  const wrapper = readFileSync(path.join(repo, 'deploy/hermes/aipharmagent_cycle.sh'), 'utf8');
  // The job owns the schedule, so its wrapper is the one place that enables conversion.
  assert.match(wrapper, /export AIPHARM_HERMES_CONVERT="\$\{AIPHARM_HERMES_CONVERT:-hermes\}"/);
  // Two documents fit the 900 s collect stage even if both exhaust a 420 s conversion (840 s).
  assert.match(wrapper, /export AIPHARM_HERMES_MAX_PER_RUN="\$\{AIPHARM_HERMES_MAX_PER_RUN:-2\}"/);
  assert.match(wrapper, /foundation-cycle\.mjs/);
  assert.match(wrapper, /\/opt\/aipharmagent-cg/);
  assert.match(wrapper, /\$REPO\/\.env/);
  assert.equal(/(?:^|\s)(?:\.|source)\s+["']?\$REPO\/\.env/.test(wrapper), false);
  assert.equal(/hermes-run\.mjs/.test(wrapper), false);
  assert.equal(/pipeline\/cycle\.py|burst_|ingest_bundle/.test(wrapper), false);
  const unit = readFileSync(path.join(repo, 'deploy/aipharmagent-ingest.service'), 'utf8');
  assert.match(unit, /^Environment=AIPHARM_HERMES_CONVERT=hermes$/m);
  assert.match(unit, /^Environment=AIPHARM_HERMES_MAX_PER_RUN=2$/m);
  assert.match(unit, /hermes-budget\.mjs --begin/);
});

test('the vault stage uses the shared gate by default and stages nothing while it is contained', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gate-vault-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const inbox = path.join(dir, 'inbox');
  const folder = path.join(dir, 'vault', 'notes');
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, 'note.md'), '# note\n\nLe pharmacien doit vérifier la dose rénale avant de renouveler une ordonnance.');
  const result = await runVault({ folder, inbox, limit: 1 });
  assert.equal(result.ingested, 0);
  assert.equal(result.deferred, true);
  assert.equal(result.containment, 'hermes-gate-off');
  assert.deepEqual(result.failed, []);
  // Nothing was touched: no inbox, no cursor, no draft.
  await assert.rejects(fs.stat(inbox), /ENOENT/);
});

test('the Reclamacie stage uses the shared gate by default and blocks instead of staging', async (t) => {
  const bytes = Buffer.from('%PDF-1.4 synthetic non-private fixture');
  const doc = {
    id: 'anticoag-boite-a-outil',
    url: 'https://reclamacie.com/ajustements/Anticoag-boite-a-outil.pdf',
    sha256: sha(bytes),
    bytes: bytes.length,
    pages: 1,
  };
  const manifest = {
    version: 1,
    sourceHost: 'reclamacie.com',
    rightsStatus: 'unknown-human-source-rights-check-required',
    documents: [doc],
  };
  let fetched = 0;
  const result = await stageReclamacie({
    manifest,
    dryRun: false,
    limit: 1,
    fetchSource: async () => { fetched += 1; return new Response(bytes, { headers: { 'content-type': 'application/pdf' } }); },
  });
  assert.equal(result.deferred, true);
  assert.equal(result.containment, 'hermes-gate-off');
  assert.deepEqual(result.results, []);
  assert.equal(fetched, 0, 'containment must not fetch the source');
});

test('a dry run still validates without conversion or staging', async (t) => {
  const bytes = Buffer.from('%PDF-1.4 synthetic non-private fixture');
  const doc = {
    id: 'anticoag-boite-a-outil',
    url: 'https://reclamacie.com/ajustements/Anticoag-boite-a-outil.pdf',
    sha256: sha(bytes),
    bytes: bytes.length,
    pages: 1,
  };
  const result = await stageReclamacie({
    manifest: { version: 1, sourceHost: 'reclamacie.com', rightsStatus: 'unknown-human-source-rights-check-required', documents: [doc] },
    dryRun: true,
    limit: 1,
    fetchSource: async () => new Response(bytes, { headers: { 'content-type': 'application/pdf' } }),
    ingestDocument: async (_input, options) => ({ slug: 'dry', dryRun: options.dryRun, layer: 'working-memory', shared: false }),
  });
  assert.equal(result.results[0].status, 'validated');
});

async function readStateOrEmpty(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return { documents: {}, attempts: {}, failures: {} }; throw error; }
}

async function containmentFixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-contain-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const first = 'https://www.inesss.qc.ca/guides/first.html';
  const second = 'https://www.opq.org/guides/second.html';
  let fetches = 0;
  const config = { version: 1, sources: [{ id: 'a', seed: first, mode: 'direct' }, { id: 'b', seed: second, mode: 'direct' }] };
  const page = '<html><body><p>Le pharmacien doit vérifier la dose rénale avant de renouveler une ordonnance. La posologie maximale est de 4 g par jour.</p></body></html>';
  return {
    dir, first, second, config,
    stateFile: path.join(dir, 'state.json'),
    inbox: path.join(dir, 'inbox'),
    fetcher: async () => { fetches += 1; return new Response(page, { headers: { 'content-type': 'text/html' } }); },
    fetches: () => fetches,
  };
}

test('a contained gate defers every due source without touching acquisition or source state', async (t) => {
  const fixture = await containmentFixture(t);
  const contained = { enabled: false, mode: 'contained' };
  const report = await collect({
    config: fixture.config, stateFile: fixture.stateFile, inbox: fixture.inbox,
    fetcher: fixture.fetcher, conversion: contained,
  });
  assert.equal(report.pagesFetched, 0, 'no source is fetched while contained');
  assert.equal(fixture.fetches(), 0);
  assert.equal(report.hermes.deferred, 2);
  assert.equal(report.status, 'degraded');
  assert.ok(report.errors.every((entry) => entry.category === 'hermes-containment-deferred'));
  assert.equal(report.ingested.length, 0);
  const state = await readStateOrEmpty(fixture.stateFile);
  assert.deepEqual(Object.keys(state.failures || {}), [], 'no source is marked failed');
  assert.deepEqual(Object.keys(state.attempts || {}), [], 'no fairness slot is consumed');
  assert.deepEqual(Object.keys(state.documents || {}), [], 'no document state is written');

  // Once enabled, the same sources are immediately eligible: no backoff was recorded for them.
  const ingested = [];
  const enabled = await collect({
    config: fixture.config, stateFile: fixture.stateFile, inbox: fixture.inbox,
    fetcher: fixture.fetcher, conversion: { enabled: true, mode: 'hermes' },
    ingest: async (input) => {
      ingested.push(input.name);
      const slug = `synthetic-${ingested.length}`;
      await fs.mkdir(path.join(fixture.inbox, slug), { recursive: true });
      const payload = { '@id': 'urn:synthetic:reference', text: 'Public synthetic reference' };
      await fs.writeFile(path.join(fixture.inbox, slug, `${slug}.jsonld`), JSON.stringify(payload));
      await fs.writeFile(path.join(fixture.inbox, slug, 'intake.receipt.json'), JSON.stringify({
        slug, status: 'written', contextGraphId: 'aipharmagent', layer: 'working-memory', shared: false, payloadHash: sha(JSON.stringify(payload)),
      }));
      return { slug };
    },
  });
  assert.equal(enabled.ingested.length, 2, JSON.stringify(enabled.errors));
  assert.equal(ingested.length, 2);
});

test('an exhausted cycle budget defers without fetching or recording a source failure', async (t) => {
  const fixture = await containmentFixture(t);
  const budget = path.join(fixture.dir, 'budget.json');
  await fs.writeFile(budget, JSON.stringify({ version: 1, cycleId: 'c', startedAt: new Date().toISOString(), max: 1, attempts: 1, spends: [{ at: new Date().toISOString(), stage: 'vault' }] }));
  const previous = process.env.AIPHARM_HERMES_BUDGET;
  process.env.AIPHARM_HERMES_BUDGET = budget;
  t.after(() => { if (previous === undefined) delete process.env.AIPHARM_HERMES_BUDGET; else process.env.AIPHARM_HERMES_BUDGET = previous; });
  const report = await collect({
    config: fixture.config, stateFile: fixture.stateFile, inbox: fixture.inbox,
    fetcher: fixture.fetcher, conversion: { enabled: true, mode: 'hermes' },
  });
  assert.equal(fixture.fetches(), 0);
  assert.equal(report.hermes.deferred, 2);
  assert.equal(report.status, 'degraded');
  assert.ok(report.errors.some((entry) => entry.category === 'hermes-conversion-budget'));
  const state = await readStateOrEmpty(fixture.stateFile);
  assert.deepEqual(Object.keys(state.failures || {}), []);
  assert.deepEqual(Object.keys(state.attempts || {}), []);
});

test('an attempted conversion failure still backs a source off; a pause category does not', async (t) => {
  const fixture = await containmentFixture(t);
  const single = { version: 1, sources: [fixture.config.sources[0]] };
  let mode = 'hermes-convert-failed';
  const before = Date.now();
  const report = await collect({
    config: single, stateFile: fixture.stateFile, inbox: fixture.inbox, fetcher: fixture.fetcher,
    conversion: { enabled: true, mode: 'hermes' },
    ingest: async () => { throw new HermesGateRefusal('refused: hermes-timeout', mode); },
  });
  assert.equal(report.hermes.deferred, 1);
  const state = JSON.parse(await fs.readFile(fixture.stateFile, 'utf8'));
  const url = fixture.first;
  assert.equal(state.failures[url].category, 'hermes-convert-failed');
  const delay = state.failures[url].until - before;
  assert.ok(delay >= 55 * 60 * 1000 && delay <= 65 * 60 * 1000, `attempted failure backs off ~1h, got ${delay}`);
  assert.equal(state.failures[url].failed, false);

  // A pause category from the same code path must not create or modify a failure entry.
  const second = await containmentFixture(t);
  mode = 'hermes-conversion-budget';
  await collect({
    config: single, stateFile: second.stateFile, inbox: second.inbox, fetcher: second.fetcher,
    conversion: { enabled: true, mode: 'hermes' },
    ingest: async () => { throw new HermesGateRefusal('cycle budget refused (budget-exhausted)', mode); },
  });
  const paused = await readStateOrEmpty(second.stateFile);
  assert.deepEqual(Object.keys(paused.failures || {}), []);
});
