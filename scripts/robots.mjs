// Adapter-side acquisition boundary: robots is checked before any source is handed to intake.
// Anything uncertain refuses (network error, 5xx, 401/403, oversized or unusable rules), while a
// genuine 404/410 means "no rules for this host". The group for our own acquisition identity is
// consulted before the wildcard group, so a host that disallows AI-PharmAgent cannot be read.
import { USER_AGENT } from './official-http.mjs';

const MAX_ROBOTS = 256 * 1024;
// The robots product token of the User-Agent we actually send (e.g. `AI-PharmAgent`), which sits
// inside the default `Mozilla/5.0 (compatible; …)` form; a custom AIPHARM_USER_AGENT still uses its
// leading product token.
const productToken = /AI-PharmAgent\//i.test(USER_AGENT) ? 'AI-PharmAgent' : (/^[\w.-]+/.exec(USER_AGENT)?.[0] || 'ai-pharmagent');
export const ROBOTS_AGENT = productToken.toLowerCase();

// Returns null when a non-empty body carries no recognisable robots directive: an HTML-ish or plain
// error page is not a permission to fetch.
function rulesFor(text, agent = ROBOTS_AGENT) {
  const groups = [];
  let current = null;
  let directives = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const index = line.indexOf(':');
    if (index < 1) continue;
    const field = line.slice(0, index).trim().toLowerCase();
    const value = line.slice(index + 1).trim();
    if (field === 'user-agent') {
      directives += 1;
      if (!current || current.rules.length) { current = { agents: [], rules: [] }; groups.push(current); }
      current.agents.push(value.toLowerCase());
    } else if (field === 'allow' || field === 'disallow') {
      directives += 1;
      if (!current) { current = { agents: ['*'], rules: [] }; groups.push(current); }
      current.rules.push({ allow: field === 'allow', path: value });
    }
  }
  if (text.trim() && !directives) return null;
  // Several groups may name the same agent; the standard combines them rather than picking one.
  const named = groups.filter((group) => group.agents.includes(agent));
  const chosen = named.length ? named : groups.filter((group) => group.agents.includes('*'));
  return chosen.flatMap((group) => group.rules);
}

function matches(rule, pathname) {
  if (!rule) return false;
  const anchored = rule.endsWith('$');
  const body = anchored ? rule.slice(0, -1) : rule;
  const pattern = body.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\S]*');
  return new RegExp(`^${pattern}${anchored ? '$' : ''}`).test(pathname);
}

export function robotsAllows(pathname, rules) {
  let best = null;
  for (const rule of rules) {
    if (!rule.path || !matches(rule.path, pathname)) continue;
    const length = rule.path.replace(/\$$/, '').length;
    if (!best || length > best.length || (length === best.length && rule.allow && !best.allow)) best = { ...rule, length };
  }
  return best ? best.allow : true;
}

export async function robotsPermits(url, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  let address;
  try { address = new URL(url); } catch { return false; }
  if (address.protocol !== 'https:' || address.username || address.password || address.port) return false;
  const robots = new URL('/robots.txt', address.origin);
  let response;
  try { response = await fetchImpl(robots, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': USER_AGENT, Accept: 'text/plain,*/*;q=0.8' } }); }
  catch { return false; }
  const drop = async () => { try { await response.body?.cancel?.(); } catch { /* already closed */ } };
  if (response.status === 404 || response.status === 410) { await drop(); return true; }
  if (!response.ok) { await drop(); return false; }
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_ROBOTS) { await drop(); return false; }
  const parts = [];
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_ROBOTS) { await drop(); return false; }
      parts.push(Buffer.from(chunk));
    }
  } catch { return false; }
  const text = Buffer.concat(parts).toString('utf8');
  // A body that looks like an HTML error page, or carries no recognisable directive at all, is not
  // a rules file; refuse rather than read it as "everything is allowed".
  if (/^\s*</.test(text)) return false;
  const rules = rulesFor(text);
  if (!rules) return false;
  return robotsAllows(`${address.pathname}${address.search}`, rules);
}
