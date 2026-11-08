import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');

const ROOT = path.resolve(import.meta.dirname, '../site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
let statusMode = 'ok';
let writerMode = 'success';
let writerCalls = 0;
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
      if (writerMode === 'network') return req.socket.destroy();
      if (writerMode === '401') { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":"Owner password required"}'); }
      if (writerMode === '400') { res.writeHead(400, { 'content-type': 'application/json' }); return res.end('{"error":"Intake failed"}'); }
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"slug":"synthetic-draft","shared":false}');
    }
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
async function pageAt(width, height, route, { javaScriptEnabled = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, javaScriptEnabled, permissions: [] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !/Failed to load resource.*(?:401|400|404)/.test(message.text())) errors.push(message.text()); });
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(`${base}${route}`, { waitUntil: 'networkidle' });
  return { context, page, errors, requests };
}

for (const width of [1440, 390, 320]) {
  for (const route of ['/', '/comment.html', '/writer', '/patient-demo.html']) {
    const { context, page, errors, requests } = await pageAt(width, 900, route);
    const metrics = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth - innerWidth, h1: document.querySelectorAll('h1').length, skip: Boolean(document.querySelector('a.skip')), storage: localStorage.length + sessionStorage.length }));
    check(`${route} ${width}px no horizontal overflow`, metrics.overflow <= 1, String(metrics.overflow));
    check(`${route} ${width}px one h1`, metrics.h1 === 1, String(metrics.h1));
    check(`${route} ${width}px skip link`, metrics.skip);
    check(`${route} ${width}px no runtime errors`, errors.length === 0, errors.join(' | '));
    check(`${route} ${width}px same-origin only`, requests.every((value) => value.startsWith(base) || value.startsWith('data:')), requests.filter((value) => !value.startsWith(base)).join(','));
    if (route === '/') {
      check(`home ${width}px status displayed`, (await page.locator('#count-documents').textContent()) === '42');
      check(`home ${width}px pipeline critical/degraded aggregate`, (await page.locator('#pipeline-stages').textContent()) === '2 échecs · 1 dégradées / 6');
      check(`home ${width}px pipeline failed status`, (await page.locator('#pipeline-date').textContent()).includes('Cycle en échec'));
      check(`home ${width}px clinical non-claim`, (await page.locator('#status-message').textContent()).includes('ne démontre pas'));
    }
    if (route === '/patient-demo.html') check(`demo ${width}px no storage`, metrics.storage === 0);
    await context.close();
  }
}

// Keyboard skip link is first focus target.
{
  const { context, page } = await pageAt(390, 900, '/');
  await page.keyboard.press('Tab');
  const first = await page.evaluate(() => ({ tag: document.activeElement?.tagName, text: document.activeElement?.textContent?.trim() }));
  check('home keyboard first focus is skip link', first.tag === 'A' && first.text === 'Aller au contenu', JSON.stringify(first));
  await page.keyboard.press('Enter');
  check('home skip link moves focus to main', await page.evaluate(() => document.activeElement?.id === 'main'));
  await context.close();
}

// Clipboard denial reveals and focuses the selectable prompt.
{
  const { context, page } = await pageAt(390, 900, '/');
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
  const { context, page } = await pageAt(390, 900, '/');
  const text = await page.locator('#status-message').textContent();
  check(`home status ${mode} is explicit`, /Impossible de charger|ne présume/i.test(text), text);
  await context.close();
}
statusMode = 'ok';

// Writer success, auth failure, server failure and client-side host rejection.
{
  const { context, page, errors } = await pageAt(390, 900, '/writer');
  const fill = async () => { await page.selectOption('#kind', 'text'); await page.fill('#text', 'Synthetic public pharmacy source text.'); await page.fill('#password', 'synthetic-password'); await page.check('#confirm'); };
  await fill();
  writerMode = 'success';
  await page.click('#submit');
  await page.waitForFunction(() => !document.querySelector('#result').hidden);
  check('writer success reports private draft', (await page.locator('#result').textContent()).includes('Brouillon reçu'));
  check('writer success clears password and consent', (await page.inputValue('#password')) === '' && !(await page.isChecked('#confirm')));
  check('writer success uses no browser storage', await page.evaluate(() => localStorage.length + sessionStorage.length === 0));
  await page.reload({ waitUntil: 'networkidle' });
  await fill(); writerMode = '401'; await page.click('#submit');
  await page.waitForFunction(() => !document.querySelector('#result').hidden);
  check('writer 401 message is explicit', (await page.locator('#result').textContent()).includes('Mot de passe refusé'));
  await page.reload({ waitUntil: 'networkidle' });
  await fill(); writerMode = '400'; await page.click('#submit');
  await page.waitForFunction(() => !document.querySelector('#result').hidden);
  check('writer 400 message is explicit', (await page.locator('#result').textContent()).includes('n’a pas été confirmé'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.selectOption('#kind', 'url'); await page.fill('#url', 'https://evil.example/source.pdf'); await page.fill('#password', 'synthetic-password'); await page.check('#confirm'); await page.click('#submit');
  await page.waitForFunction(() => !document.querySelector('#result').hidden);
  check('writer rejects unlisted URL before request', (await page.locator('#result').textContent()).includes('lien HTTPS public autorisé'));
  check('writer no runtime errors', errors.length === 0, errors.join(' | '));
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
  const { context, page } = await pageAt(390, 900, '/comment.html', { javaScriptEnabled: false });
  check('comment page readable without JavaScript', (await page.locator('body').textContent()).includes('Confidentialité et droits'));
  await context.close();
}

await browser.close();
server.close();
const failed = results.filter((result) => !result.ok);
console.log(JSON.stringify({ checks: results.length, failed: failed.length, writerCalls, failures: failed }, null, 2));
process.exitCode = failed.length ? 1 : 0;
