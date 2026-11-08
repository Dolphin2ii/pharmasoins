import { publishEligible } from '../../scripts/publish-eligible.mjs';

const inbox = process.env.AIPHARM_TEST_INBOX;
const slug = process.env.AIPHARM_TEST_SLUG;
const wm = new Map();
const swm = new Map();
const request = async (method, route, body) => {
  if (route === '/api/query') {
    const selected = [...(body.view === 'shared-working-memory' ? swm : wm).values()].filter((quad) => body.sparql.includes(`<${quad.subject}>`));
    return { results: { bindings: selected.map((quad) => ({ s: quad.subject, p: quad.predicate, o: quad.object })) } };
  }
  if (route.endsWith('/wm/write')) for (const quad of body.quads) wm.set(JSON.stringify(quad), quad);
  if (route.endsWith('/swm/share')) for (const [key, quad] of wm) swm.set(key, quad);
  return {};
};

try {
  const result = await publishEligible({ inbox, slug, dryRun: false, request });
  console.log(JSON.stringify({ status: result.status, reused: result.reused === true }));
} catch (error) {
  console.log(JSON.stringify({ status: 'error', message: error.message }));
  process.exitCode = 1;
}
