import fs from 'node:fs/promises';
import path from 'node:path';
import { publishEligible } from '../../scripts/publish-eligible.mjs';

const inbox = process.env.AIPHARM_TEST_INBOX;
const slug = process.env.AIPHARM_TEST_SLUG;
const statePath = path.join(inbox, '.test-graph.json');
const readState = async () => {
  try { return JSON.parse(await fs.readFile(statePath, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return { wm: [], swm: [] }; throw error; }
};
const writeState = async (state) => {
  const pending = `${statePath}.${process.pid}.tmp`;
  await fs.writeFile(pending, JSON.stringify(state));
  await fs.rename(pending, statePath);
};
const request = async (method, route, body) => {
  const state = await readState();
  if (route === '/api/query') {
    if (body.sparql.includes('publicationStatus')) {
      const committed = new Set(state.swm.filter((quad) => quad.predicate.endsWith('publicationStatus')).map((quad) => quad.subject));
      return { results: { bindings: state.swm.filter((quad) => committed.has(quad.subject)).map((quad) => ({ s: quad.subject, p: quad.predicate, o: quad.object })) } };
    }
    const selected = (body.view === 'shared-working-memory' ? state.swm : state.wm).filter((quad) => body.sparql.includes(`<${quad.subject}>`));
    return { results: { bindings: selected.map((quad) => ({ s: quad.subject, p: quad.predicate, o: quad.object })) } };
  }
  if (route.endsWith('/wm/write')) {
    state.wm.push(...body.quads);
    await writeState(state);
  }
  if (route.endsWith('/swm/share')) {
    state.swm = [...state.wm];
    await writeState(state);
  }
  return {};
};

try {
  const result = await publishEligible({ inbox, slug, dryRun: false, request });
  console.log(JSON.stringify({ status: result.status, reused: result.reused === true }));
} catch (error) {
  console.log(JSON.stringify({ status: 'error', message: error.message }));
  process.exitCode = 1;
}
