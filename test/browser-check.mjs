import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');

const ROOT = path.resolve(import.meta.dirname, '../site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
let statusMode = 'ok';
let writerMode = 'success';
let writerCalls = 0;
const writerRequests = [];
const status = (overrides = {}) => ({ officialDocuments: 42, sourceSegments: 221, candidateCount: 42, proposals: 5, sharedClinicalReady: false, updatedAt: '2026-11-07T12:00:00.000Z', sourceVersion: 12, pipeline: { status: 'failed', lastCompletedAt: '2026-11-07T11:00:00.000Z', criticalStages: 2, degradedStages: 1, totalStages: 6 }, reviewedCoverage: { status: 'reported', total: 31, unknown: 31, reviewed: 0 }, independentSourceNeeds: 1, ...overrides });
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (url.pathname === '/status') {
      if (statusMode === 'unavailable') { res.writeHead(503); return res.end('unavailable'); }
      if (statusMode === 'bad') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"officialDocuments":"many"}'); }
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(status()));
    }
    if (url.pathname === '/writer-api/intake') {
      writerCalls++;
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      writerRequests.push({ query: url.search, type: req.headers['content-type'], body: body.toString('utf8').slice(0, 512), bytes: body.length });
      if (writerMode === 'network') return req.socket.destroy();
      if (writerMode === '401') { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":"Owner password required"}'); }
      if (writerMode === '400') { res.writeHead(400, { 'content-type': 'application/json' }); return res.end('{"error":"Intake failed"}'); }
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"slug":"synthetic-draft","shared":false}');
    }
    if (url.pathname === '/refused.js') return req.socket.destroy();
    let name = url.pathname === '/' ? 'index.html' : url.pathname === '/writer' ? 'writer.html' : url.pathname.slice(1);
    if (!name || name.includes('/') || name.includes('..')) { res.writeHead(404); return res.end(); }
    const data = await fs.readFile(path.join(ROOT, name));
    res.writeHead(200, { 'content-type': TYPES[path.extname(name)] || 'application/octet-stream', 'content-security-policy': name === 'patient-demo.html' ? "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; img-src 'none'; font-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'" : '' });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || chromium.executablePath(), args: ['--no-sandbox'] });
const results = [];
const check = (name, condition, detail = '') => { results.push({ name, ok: Boolean(condition), detail }); if (!condition) console.log(`FAIL ${name} ${detail}`); };
// Only the deliberate mocked writer socket reset is expected network noise; every other resource failure stays an error.
const isExpectedWriterReset = (text, url = '') => /net::ERR_/.test(text) && url.includes('/writer-api/intake');
check('harness ignores only the mocked writer reset, not other network failures',
  isExpectedWriterReset('Failed to load resource: net::ERR_EMPTY_RESPONSE', `${base}/writer-api/intake?kind=text`)
  && !isExpectedWriterReset('Failed to load resource: net::ERR_CONNECTION_REFUSED', `${base}/site.js`)
  && !isExpectedWriterReset('Failed to load resource: net::ERR_CONNECTION_REFUSED', 'https://cdn.example.com/app.js'));
async function pageAt(width, height, route, { javaScriptEnabled = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, javaScriptEnabled, permissions: [] });
  const page = await context.newPage();
  const errors = [];
  const expected = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const url = message.location()?.url;
    if (isExpectedWriterReset(message.text(), url)) { expected.push(url); return; }
    if (/Failed to load resource.*(?:401|400|404)/.test(message.text())) return;
    errors.push(`${message.text()} [${url || ''}]`);
  });
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(`${base}${route}`, { waitUntil: 'networkidle' });
  return { context, page, errors, requests, expected };
}

for (const width of [1440, 390, 320]) {
  for (const route of ['/', '/patient.html', '/professionnel.html', '/agent.html', '/documents.html', '/writer', '/patient-demo.html']) {
    const { context, page, errors, requests } = await pageAt(width, 900, route);
    const metrics = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth - innerWidth, h1: document.querySelectorAll('h1').length, skip: Boolean(document.querySelector('a.skip')), storage: localStorage.length + sessionStorage.length }));
    check(`${route} ${width}px no horizontal overflow`, metrics.overflow <= 1, String(metrics.overflow));
    check(`${route} ${width}px one h1`, metrics.h1 === 1, String(metrics.h1));
    check(`${route} ${width}px skip link`, metrics.skip);
    check(`${route} ${width}px no runtime errors`, errors.length === 0, errors.join(' | '));
    check(`${route} ${width}px same-origin only`, requests.every((value) => value.startsWith(base) || value.startsWith('data:')), requests.filter((value) => !value.startsWith(base)).join(','));
    // The status inventory moved from the one-page landing to the professional page.
    if (route === '/professionnel.html') {
      check(`professionnel ${width}px status displayed`, (await page.locator('#count-documents').textContent()) === '42');
      check(`professionnel ${width}px pipeline critical/degraded aggregate`, (await page.locator('#pipeline-stages').textContent()) === '2 échecs · 1 dégradées / 6');
      check(`professionnel ${width}px pipeline failed status`, (await page.locator('#pipeline-date').textContent()).includes('Cycle en échec'));
      check(`professionnel ${width}px clinical non-claim`, (await page.locator('#status-message').textContent()).includes('ne démontre pas'));
    }
    if (route === '/patient-demo.html') check(`demo ${width}px no storage`, metrics.storage === 0);
    await context.close();
  }
}

// Each audience page carries the same navigation and the landing page carries no inventory.
{
  const { context, page } = await pageAt(1440, 900, '/');
  const landing = await page.evaluate(() => ({
    nav: [...document.querySelectorAll('header nav a')].map((a) => a.getAttribute('href')),
    choices: [...document.querySelectorAll('nav.entrances a')].map((a) => a.getAttribute('href')),
    inventory: document.querySelectorAll('.inventory, #count-documents, #status-message').length,
  }));
  check('landing header nav reaches the three pages and /documents.html',
    ['/patient.html', '/professionnel.html', '/agent.html', '/documents.html'].every((href) => landing.nav.includes(href)), landing.nav.join(','));
  check('landing has exactly three audience choices', landing.choices.join(',') === '/patient.html,/professionnel.html,/agent.html', landing.choices.join(','));
  check('landing shows no status inventory', landing.inventory === 0, String(landing.inventory));
  await context.close();
  for (const route of ['/patient.html', '/professionnel.html', '/agent.html']) {
    const { context: pageContext, page: audiencePage } = await pageAt(1440, 900, route);
    const nav = await audiencePage.evaluate(() => [...document.querySelectorAll('header nav a')].map((a) => a.getAttribute('href')));
    check(`${route} header nav reaches the three pages and /documents.html`,
      ['/patient.html', '/professionnel.html', '/agent.html', '/documents.html'].every((href) => nav.includes(href)), nav.join(','));
    if (route === '/patient.html') {
      check('patient primary call to action opens the accountless intake', await audiencePage.locator('main a.button').getAttribute('href') === '/intake.html');
      check('patient page does not repeat dead language links', await audiencePage.locator('.lang-switch a').count() === 0);
      const text = await audiencePage.locator('body').textContent();
      check('patient page never says conseil', !/conseil/i.test(text), (text.match(/.{0,40}conseil.{0,40}/i) || [''])[0]);
    }
    await pageContext.close();
  }
}

// Keyboard skip link is first focus target, then the three choices in order.
{
  const { context, page } = await pageAt(390, 900, '/');
  await page.keyboard.press('Tab');
  const first = await page.evaluate(() => ({ tag: document.activeElement?.tagName, text: document.activeElement?.textContent?.trim() }));
  check('home keyboard first focus is skip link', first.tag === 'A' && first.text === 'Aller au contenu', JSON.stringify(first));
  await page.keyboard.press('Enter');
  check('home skip link moves focus to main', await page.evaluate(() => document.activeElement?.id === 'main'));
  const order = [];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(() => document.activeElement?.getAttribute('href') || ''));
  }
  check('home tab order visits the three audience choices in order',
    order.join(',') === '/patient.html,/professionnel.html,/agent.html', order.join(','));
  check('keyboard focus on a choice is visible',
    await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle) !== 'none');
  await context.close();
}

// Clipboard denial reveals and focuses the selectable prompt (now on the agent page).
{
  const { context, page } = await pageAt(390, 900, '/agent.html');
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => ({ writeText: () => Promise.reject(new Error('denied')) }) });
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.click('#copy');
  await page.waitForFunction(() => !document.querySelector('#copied').hidden);
  const fallback = await page.evaluate(() => ({ text: document.querySelector('#copied').textContent, open: document.querySelector('#prompt').closest('details').open, focused: document.activeElement?.id }));
  check('clipboard denial is explained', fallback.text.includes('Copie indisponible'), fallback.text);
  check('clipboard denial opens and focuses prompt', fallback.open && fallback.focused === 'prompt', JSON.stringify(fallback));
  await context.close();
}

// Status failure and malformed responses stay explicit.
for (const mode of ['unavailable', 'bad']) {
  statusMode = mode;
  const { context, page } = await pageAt(390, 900, '/professionnel.html');
  const text = await page.locator('#status-message').textContent();
  check(`professionnel status ${mode} is explicit`, /Impossible de charger|ne présume/i.test(text), text);
  await context.close();
}
statusMode = 'ok';

// Writer success, auth failure, server failure, client-side host rejection, file/URL/contribution success and a lost connection.
{
  const { context, page, errors, expected } = await pageAt(390, 900, '/writer');
  const fill = async () => { await page.selectOption('#kind', 'text'); await page.fill('#text', 'Synthetic public pharmacy source text.'); await page.fill('#password', 'synthetic-password'); await page.check('#confirm'); };
  const submit = async () => { await page.click('#submit'); await page.waitForFunction(() => !document.querySelector('#result').hidden); return page.locator('#result').textContent(); };
  const last = () => writerRequests.at(-1);
  await fill();
  writerMode = 'success';
  check('writer success reports private draft', (await submit()).includes('Brouillon reçu'));
  check('writer success clears password and consent', (await page.inputValue('#password')) === '' && !(await page.isChecked('#confirm')));
  check('writer success uses no browser storage', await page.evaluate(() => localStorage.length + sessionStorage.length === 0));
  check('writer success sends no browser credentials in the URL', !last().query.includes('synthetic-password'));
  await page.reload({ waitUntil: 'networkidle' });
  await fill(); writerMode = '401';
  check('writer 401 message is explicit', (await submit()).includes('Mot de passe refusé'));
  await page.reload({ waitUntil: 'networkidle' });
  await fill(); writerMode = '400';
  check('writer 400 message is explicit', (await submit()).includes('n’a pas été confirmé'));
  await page.reload({ waitUntil: 'networkidle' });
  const rejectedCalls = writerCalls;
  await page.selectOption('#kind', 'url'); await page.fill('#url', 'https://evil.example/source.pdf'); await page.fill('#password', 'synthetic-password'); await page.check('#confirm');
  check('writer rejects unlisted URL before request', (await submit()).includes('lien HTTPS public autorisé'));
  check('writer unlisted URL never reaches the API', writerCalls === rejectedCalls, `${rejectedCalls} → ${writerCalls}`);
  await page.reload({ waitUntil: 'networkidle' });
  writerMode = 'success';
  await page.selectOption('#kind', 'url'); await page.fill('#url', 'https://www.opq.org/synthetic-source'); await page.fill('#password', 'synthetic-password'); await page.check('#confirm');
  check('writer URL success reports private draft', (await submit()).includes('Brouillon reçu'));
  check('writer URL success sends kind=url with the source URL', /kind=url/.test(last().query) && last().body === 'https://www.opq.org/synthetic-source', JSON.stringify(last()));
  await page.reload({ waitUntil: 'networkidle' });
  await page.selectOption('#kind', 'file');
  await page.setInputFiles('#file', { name: 'synthetic-source.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic professional source text. No patient data.') });
  await page.fill('#password', 'synthetic-password'); await page.check('#confirm');
  check('writer file success reports private draft', (await submit()).includes('Brouillon reçu'));
  check('writer file success sends kind=file with filename and content', /kind=file/.test(last().query) && last().query.includes('filename=synthetic-source.txt') && last().body.startsWith('Synthetic professional source text'), JSON.stringify({ ...last(), body: last().body.slice(0, 40) }));
  await page.reload({ waitUntil: 'networkidle' });
  await page.selectOption('#kind', 'contribution'); await page.fill('#contribution', 'Extrait synthétique de discussion professionnelle, sans donnée patient.'); await page.selectOption('#contribution-kind', 'reference');
  await page.fill('#password', 'synthetic-password'); await page.check('#contribution-consent'); await page.check('#confirm');
  check('writer contribution success reports private draft', (await submit()).includes('Brouillon reçu'));
  const contribution = (() => { try { return JSON.parse(last().body); } catch { return {}; } })();
  check('writer contribution success sends consented non-patient JSON', /kind=contribution/.test(last().query) && contribution.consent === true && contribution.noPatientData === true && contribution.kind === 'reference', JSON.stringify(contribution));
  check('writer contribution success clears consent', !(await page.isChecked('#contribution-consent')));
  await page.reload({ waitUntil: 'networkidle' });
  await fill(); writerMode = 'network';
  check('writer network failure is explicit', (await submit()).includes('n’a pas pu être confirmée'));
  check('writer network failure keeps the password for a deliberate retry', (await page.inputValue('#password')) === 'synthetic-password');
  check('harness suppressed exactly the mocked writer reset', expected.length === 1 && expected[0].includes('/writer-api/intake'), JSON.stringify(expected));
  check('writer no runtime errors', errors.length === 0, errors.join(' | '));
  writerMode = 'success';
  await context.close();
}

// A different socket reset (an unrelated asset) is still collected, unlike the mocked writer reset.
{
  const { context, page, errors } = await pageAt(390, 900, '/');
  await page.evaluate(() => new Promise((resolve) => { const script = document.createElement('script'); script.src = '/refused.js'; script.onerror = resolve; document.head.append(script); }));
  check('unrelated resource network failure is still reported', errors.some((value) => value.includes('/refused.js')), errors.join(' | '));
  await context.close();
}

// Synthetic patient demo reaches a local receipt without storage and resets on reload.
{
  const { context, page, requests } = await pageAt(390, 900, '/patient-demo.html');
  await page.getByRole('button', { name: 'Ajouter un récit fictif' }).click();
  await page.fill('#fictional-narrative', 'Scénario entièrement fictif, sans nom ni coordonnée réelle.');
  await page.getByRole('button', { name: 'Continuer', exact: true }).click();
  for (let i = 0; i < 20; i++) {
    if (await page.getByText('Relire et préparer les questions restantes').count()) break;
    await page.locator('.main-choices .choice').first().click();
    if (await page.locator('.followup .choice').count()) await page.locator('.followup .choice').first().click();
    await page.locator('[data-next]').click();
  }
  check('demo reaches review', await page.getByText('Relire et préparer les questions restantes').count() > 0);
  const boxes = page.locator('label.consent input');
  await boxes.nth(0).check(); await boxes.nth(1).check();
  check('demo confirm enabled after both consents', await page.locator('[data-confirm]').isEnabled());
  await page.getByRole('button', { name: /Modifier/ }).first().click();
  await page.getByRole('button', { name: 'Continuer sans récit' }).click();
  await page.getByRole('button', { name: 'Revenir à la relecture' }).click();
  check('demo edits reset confirmations', !(await page.locator('label.consent input').nth(0).isChecked()) && !(await page.locator('label.consent input').nth(1).isChecked()));
  await page.locator('label.consent input').nth(0).check(); await page.locator('label.consent input').nth(1).check();
  await page.locator('[data-confirm]').click();
  check('demo completes locally', await page.getByText('Simulation terminée').count() > 0);
  check('demo stores nothing', await page.evaluate(() => localStorage.length + sessionStorage.length === 0));
  check('demo makes no external requests', requests.every((value) => value.startsWith(base) || value.startsWith('data:')));
  await page.reload({ waitUntil: 'networkidle' });
  check('demo reload resets', await page.getByText('Étape 1 sur').count() > 0);
  await context.close();
}

// No-JS explanation remains readable.
{
  const { context, page } = await pageAt(390, 900, '/documents.html', { javaScriptEnabled: false });
  check('comment page readable without JavaScript', (await page.locator('body').textContent()).includes('Confidentialité et droits'));
  await context.close();
}

await browser.close();
server.close();
const failed = results.filter((result) => !result.ok);
console.log(JSON.stringify({ checks: results.length, failed: failed.length, writerCalls, failures: failed }, null, 2));
process.exitCode = failed.length ? 1 : 0;
