import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { auditRenderedContrast, focusRingContrast } from './theme-contrast.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');

const ROOT = path.resolve(import.meta.dirname, '../site');
const SHARED = {
  '/relay/v1/envelope.js': '../clinical/shared/envelope.mjs',
  '/relay/v1/ics.js': '../clinical/shared/ics.mjs',
  '/relay/v1/relay-browser.js': '../clinical/shared/relay-browser.mjs',
  '/relay/v1/ramq.js': '../clinical/shared/ramq.mjs',
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
let statusMode = 'ok';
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
    if (url.pathname === '/relay/v1/client-config') {
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, pharmacyIntake: true, synthetic: false }));
    }
    if (SHARED[url.pathname]) {
      const data = await fs.readFile(path.resolve(ROOT, SHARED[url.pathname]));
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      return res.end(data);
    }
    if (url.pathname === '/refused.js') return req.socket.destroy();
    let name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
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
  const expected = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const url = message.location()?.url;
    if (/Failed to load resource.*(?:401|400|404)/.test(message.text())) return;
    errors.push(`${message.text()} [${url || ''}]`);
  });
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(`${base}${route}`, { waitUntil: 'networkidle' });
  return { context, page, errors, requests, expected };
}

for (const width of [320, 390, 768, 1024, 1440]) {
  for (const route of ['/', '/patient.html', '/professionnel.html', '/agent.html', '/documents.html', '/patient-demo.html']) {
    const { context, page, errors, requests } = await pageAt(width, 900, route);
    const metrics = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth - innerWidth, h1: document.querySelectorAll('h1').length, skip: Boolean(document.querySelector('a.skip')), storage: localStorage.length + sessionStorage.length }));
    check(`${route} ${width}px no horizontal overflow`, metrics.overflow <= 1, String(metrics.overflow));
    check(`${route} ${width}px one h1`, metrics.h1 === 1, String(metrics.h1));
    check(`${route} ${width}px skip link`, metrics.skip);
    check(`${route} ${width}px no runtime errors`, errors.length === 0, errors.join(' | '));
    check(`${route} ${width}px same-origin only`, requests.every((value) => value.startsWith(base) || value.startsWith('data:')), requests.filter((value) => !value.startsWith(base)).join(','));
    if (route === '/') {
      const patient = await page.locator('#patient').boundingBox();
      const teams = await page.getByRole('heading', { name: 'Pour les équipes' }).boundingBox();
      const secondary = await Promise.all(['#professionnel', '#agent'].map(id => page.locator(id).boundingBox()));
      check(`home ${width}px patient card leads the secondary paths`,
        patient.y + patient.height <= teams.y && secondary.every(card => card.y >= teams.y + teams.height
          && patient.width * patient.height > card.width * card.height && card.height >= 44 && card.width >= 44));
      check(`home ${width}px plain language`, !/\b(?:MCP|graphe)\b/i.test(await page.locator('body').innerText()));
    }
    if (['/professionnel.html', '/agent.html', '/documents.html'].includes(route)) {
      check(`${route} ${width}px technical heading`, await page.getByRole('heading', { name: 'Pour les équipes techniques' }).isVisible());
    }
    if (route === '/agent.html') {
      check(`agent ${width}px technical region has its visible name`,
        await page.getByRole('region', { name: 'Pour les équipes techniques', exact: true }).isVisible());
      check(`agent ${width}px accessible names and search description use plain language`,
        await page.getByRole('region', { name: /MCP/ }).count() === 0
        && (await page.locator('meta[name="description"]').getAttribute('content')).includes('intelligence artificielle'));
    }
    if (route === '/professionnel.html') {
      check(`professionnel ${width}px status displayed`, (await page.locator('#count-documents').textContent()) === '42');
      check(`professionnel ${width}px pipeline critical/degraded aggregate`, (await page.locator('#pipeline-stages').textContent()) === '2 étapes en échec sur 6 · 1 étape dégradée');
      check(`professionnel ${width}px pipeline failed status`, (await page.locator('#pipeline-date').textContent()).includes('Cycle en échec'));
      check(`professionnel ${width}px clinical non-claim`, (await page.locator('#status-message').textContent()).includes('ne démontre pas'));
    }
    if (route === '/patient-demo.html') check(`demo ${width}px no storage`, metrics.storage === 0);
    await context.close();
  }
}

for (const width of [320, 390, 768, 1024, 1440]) {
  const { context, page } = await pageAt(width, 900, '/patient.html');
  const contact = page.getByRole('region', { name: 'Joindre votre pharmacie', exact: true });
  const bodyText = await page.locator('body').textContent();
  check(`patient ${width}px primary action targets the single open contact section`,
    await contact.count() === 1 && await contact.isVisible()
      && await contact.locator('h2#joindre-pharmacie').count() === 1
      && await page.locator('#joindre').count() === 0
      && await page.locator('a[href="/documents.html#pour-qui"]').count() === 0
      && !/Pharmacies disponibles|Pharmacie PharmaSoins|514-555-0142/.test(bodyText ?? '')
      && await page.locator('main a.button').first().getAttribute('href') === '#joindre-pharmacie');
  const bounds = await contact.getByText(/Appelez votre pharmacie/).boundingBox();
  check(`patient ${width}px pharmacy phone guidance visible and fits`,
    bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
  await page.evaluate(() => localStorage.setItem('aipharmagent.intake.lang', 'it'));
  await page.getByRole('link', { name: 'Voir le formulaire' }).click();
  const language = page.locator('#lang');
  await language.locator('option[value="it"]').waitFor({ state: 'attached' });
  check(`intake ${width}px French entry overrides saved Italian`, await language.inputValue() === 'fr'
    && await page.locator('main select, main input').first().getAttribute('id') === 'lang');
  check(`intake ${width}px native language names`, (await language.locator('option').allTextContents()).join('|')
    === 'Français|English|Tiếng Việt|简体中文|繁體中文|Español|Ελληνικά|Italiano');
  for (let tab = 0; tab < 3; tab++) await page.keyboard.press('Tab');
  check(`intake ${width}px keyboard reaches language before search`, await language.evaluate(el => el === document.activeElement));
  await page.evaluate(() => history.replaceState(null, '', location.pathname + '?lang=fr&source=essai#main'));
  await language.selectOption('el');
  check(`intake ${width}px manual switch`, await page.locator('html').getAttribute('lang') === 'el'
    && await page.locator('#theme-select option:checked').textContent() === 'Comme mon appareil');
  await page.reload();
  check(`intake ${width}px refresh keeps manual selection`, await language.inputValue() === 'el'
    && new URL(page.url()).searchParams.get('lang') === 'el'
    && new URL(page.url()).searchParams.get('source') === 'essai' && new URL(page.url()).hash === '#main');
  await page.goto(base + '/patient.html');
  await page.getByRole('link', { name: 'Voir le formulaire' }).click();
  await language.locator('option[value="fr"]').waitFor({ state: 'attached' });
  check(`intake ${width}px fresh French entry resets language`, await language.inputValue() === 'fr');
  await context.close();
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
      check('patient primary action points to pharmacy phone guidance', await audiencePage.locator('main a.button').first().getAttribute('href') === '#joindre-pharmacie');
      check('patient secondary action opens intake', await audiencePage.locator('main a.button.secondary').getAttribute('href') === '/intake.html?lang=fr');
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
  await page.getByRole('button', { name: 'Ajouter un récit d’exemple' }).click();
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

// /professionnel.html and /staff.html trial framing, empty-state guidance, single registration link and return link at 5 widths.
for (const width of [320, 390, 768, 1024, 1440]) {
  {
    const { context, page, errors } = await pageAt(width, 900, '/professionnel.html');
    const pro = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - innerWidth,
      title: document.querySelector('#title')?.textContent?.trim() ?? '',
      body: document.querySelector('main')?.textContent ?? '',
    }));
    check(`professionnel ${width}px production entry and four-state separation`,
      pro.overflow <= 1
        && pro.title === 'Espace pharmacie'
        && pro.body.includes('L’inscription en ligne n’est pas disponible.')
        && !/essai|fictif|démonstration|synthétique/i.test(pro.body)
        && pro.body.includes('ne transmet aucune demande à la Régie de l’assurance maladie du Québec (RAMQ)')
        && errors.length === 0,
      JSON.stringify({ pro: { overflow: pro.overflow, title: pro.title }, errors }));
    await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width, height: 900 }, permissions: [] });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/relay/v1/directory**', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, pharmacies: [], hasMore: false }),
    }));
    await page.goto(`${base}/staff.html`, { waitUntil: 'networkidle' });
    const staff = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - innerWidth,
      message: document.querySelector('#staff-message')?.textContent?.trim() ?? '',
      lead: document.querySelector('.lead')?.textContent?.trim() ?? '',
      regCount: document.querySelectorAll('a[href="/register.html"]').length,
      regText: document.querySelector('a[href="/register.html"]')?.textContent?.trim() ?? '',
      returnText: document.querySelector('main a[href="/professionnel.html"]')?.textContent?.trim() ?? '',
    }));
    const contrast = await auditRenderedContrast(page);
    check(`staff ${width}px empty guidance, technician note, single register link, return link and contrast`,
      staff.overflow <= 1
        && staff.message.includes('Aucune pharmacie ne propose de lien de connexion pour le moment')
        && staff.lead.includes('Le technicien peut ajouter une précision; le pharmacien confirme et indique la prochaine action.')
        && staff.regCount === 1
        && staff.regText === 'Inscrire ma pharmacie'
        && staff.returnText === 'Retour à l’espace pharmacie'
        && contrast.failures.length === 0 && errors.length === 0,
      JSON.stringify({ staff, contrast: contrast.failures.slice(0, 2), errors }));
    await context.close();
  }
}

// Above-fold pharmacy contact guidance, callable emergency links and privacy box across five widths.
for (const width of [320, 390, 768, 1024, 1440]) {
  {
    const { context, page } = await pageAt(width, 900, '/');
    const homePos = await page.evaluate(() => ({
      ledeY: document.querySelector('.home-lede')?.getBoundingClientRect().top ?? 9999,
      navY: document.querySelector('.entrances')?.getBoundingClientRect().top ?? -1,
      text: document.querySelector('.home-lede')?.textContent ?? '',
    }));
    check(`home ${width}px pharmacy guidance appears above entrance cards`,
      homePos.ledeY < homePos.navY && homePos.text.includes('Trouvez comment joindre votre pharmacie'));
    await context.close();
  }
  {
    const { context, page } = await pageAt(width, 900, '/patient.html');
    const patientPos = await page.evaluate(() => {
      const cta = document.querySelector('.cta-row')?.getBoundingClientRect().top ?? -1;
      const notice = document.querySelector('.notice-inline');
      const safety = document.querySelector('.safety');
      const tel911 = safety?.querySelector('a[href="tel:911"]');
      const tel811 = safety?.querySelector('a[href="tel:811"]');
      return {
        pharmacyContactBeforeCta: (notice?.getBoundingClientRect().top ?? 9999) < cta
          && notice?.textContent.includes('Pour demander une consultation, appelez votre pharmacie.'),
        safetyBeforeCta: (safety?.getBoundingClientRect().top ?? 9999) < cta,
        safetyPx: safety ? parseFloat(getComputedStyle(safety).fontSize) : 0,
        has911: Boolean(tel911 && tel911.getBoundingClientRect().height > 0),
        has811: Boolean(tel811 && tel811.getBoundingClientRect().height > 0),
        hasOption1: (safety?.textContent ?? '').includes('option 1'),
      };
    });
    check(`patient ${width}px pharmacy contact guidance and callable 911/811 option 1 above CTA`,
      patientPos.pharmacyContactBeforeCta && patientPos.safetyBeforeCta && patientPos.safetyPx >= 16 && patientPos.has911 && patientPos.has811 && patientPos.hasOption1,
      JSON.stringify(patientPos));
    await context.close();
  }
  {
    const { context, page } = await pageAt(width, 900, '/documents.html');
    const docsTop = await page.evaluate(() => {
      const box = document.querySelector('.comment-intro .notice-inline');
      const mail = box?.querySelector('a[href="mailto:info@pharmasoins.ca"]');
      const h1 = document.querySelector('#title');
      return {
        visible: Boolean(box && box.getBoundingClientRect().height > 0),
        beforeH1: (box?.getBoundingClientRect().top ?? 9999) < (h1?.getBoundingClientRect().top ?? -1),
        hasMail: Boolean(mail),
        noHealthWarning: (box?.textContent ?? '').includes('N’envoyez aucun renseignement de santé par courriel'),
      };
    });
    check(`documents ${width}px top privacy contact box visible`,
      docsTop.visible && docsTop.beforeH1 && docsTop.hasMail && docsTop.noHealthWarning,
      JSON.stringify(docsTop));
    await context.close();
  }
}

// Fictional regressions for #49: paginated staff directory states and closed-registration link destination at 390px.
{
  // 1. Page 1 without staffOrigin (hasMore: true) -> Page 2 with staffOrigin (hasMore: false).
  const context = await browser.newContext({ viewport: { width: 390, height: 900 }, permissions: [] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/relay/v1/directory**', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? '0');
    if (offset === 0) {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          pharmacies: [{ id: 'fictive-no-staff', name: 'Pharmacie Sans Lien', city: 'Montréal', staffOrigin: null }],
          hasMore: true,
        }),
      });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        pharmacies: [{ id: 'fictive-with-staff', name: 'Pharmacie Fictive Accès', city: 'Québec', phone: '4185550109', staffOrigin: 'https://demo-fictive.example' }],
        hasMore: false,
      }),
    });
  });
  await page.goto(`${base}/staff.html`, { waitUntil: 'networkidle' });
  const pageOneState = await page.evaluate(() => ({
    cardCount: document.querySelectorAll('#staff-origins li').length,
    moreVisible: !document.getElementById('staff-more')?.hidden,
    message: document.getElementById('staff-message')?.textContent?.trim() ?? '',
  }));
  check('staff paginated page 1 without staffOrigin shows interim guidance and keeps Afficher plus visible',
    pageOneState.cardCount === 0 && pageOneState.moreVisible
      && pageOneState.message.includes('Aucun lien de connexion affiché sur cette page')
      && !pageOneState.message.includes('Aucune pharmacie ne propose de lien de connexion pour le moment'),
    JSON.stringify(pageOneState));
  await page.click('#staff-more');
  await page.waitForSelector('#staff-origins li');
  const pageTwoState = await page.evaluate(() => ({
    cardCount: document.querySelectorAll('#staff-origins li').length,
    moreHidden: Boolean(document.getElementById('staff-more')?.hidden),
    message: document.getElementById('staff-message')?.textContent?.trim() ?? '',
    href: document.querySelector('#staff-origins a.button.primary')?.getAttribute('href') ?? '',
  }));
  check('staff paginated page 2 reveals pharmacy card, clears message, and hides Afficher plus',
    pageTwoState.cardCount === 1 && pageTwoState.moreHidden && pageTwoState.message === ''
      && pageTwoState.href === 'https://demo-fictive.example/consultation/staff' && errors.length === 0,
    JSON.stringify({ pageTwoState, errors }));
  await context.close();
}

{
  // 2. Page 1 without staffOrigin (hasMore: true) -> Page 2 also without staffOrigin (hasMore: false).
  const context = await browser.newContext({ viewport: { width: 390, height: 900 }, permissions: [] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/relay/v1/directory**', async (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? '0');
    if (offset > 0) await new Promise((resolve) => setTimeout(resolve, 150));
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        pharmacies: [{ id: `fictive-${offset}`, name: `Pharmacie Sans Lien ${offset}`, staffOrigin: null }],
        hasMore: offset === 0,
      }),
    });
  });
  await page.goto(`${base}/staff.html`, { waitUntil: 'networkidle' });
  const pageOneEmpty = await page.evaluate(() => ({
    moreVisible: !document.getElementById('staff-more')?.hidden,
    message: document.getElementById('staff-message')?.textContent?.trim() ?? '',
  }));
  await Promise.all([
    page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === '/relay/v1/directory' && url.searchParams.get('offset') === '1';
    }),
    page.click('#staff-more'),
  ]);
  await page.waitForFunction(() => {
    const more = document.getElementById('staff-more');
    const message = document.getElementById('staff-message')?.textContent?.trim() ?? '';
    return more?.hidden === true && message !== '' && message !== 'Chargement…';
  });
  const exhausted = await page.evaluate(() => ({
    cardCount: document.querySelectorAll('#staff-origins li').length,
    moreHidden: Boolean(document.getElementById('staff-more')?.hidden),
    message: document.getElementById('staff-message')?.textContent?.trim() ?? '',
  }));
  check('staff announces final empty state only after paginated results are exhausted',
    pageOneEmpty.moreVisible && pageOneEmpty.message.includes('Aucun lien de connexion affiché sur cette page')
      && exhausted.cardCount === 0 && exhausted.moreHidden
      && exhausted.message.includes('Aucune pharmacie ne propose de lien de connexion pour le moment')
      && errors.length === 0,
    JSON.stringify({ pageOneEmpty, exhausted, errors }));
  await context.close();
}

{
  // 3. Closed registration destination from staff page link.
  const context = await browser.newContext({ viewport: { width: 390, height: 900 }, permissions: [] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/relay/v1/directory**', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, pharmacies: [], hasMore: false }),
  }));
  await page.route('**/relay/v1/client-config', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, registration: 'closed-synthetic-only' }),
  }));
  await page.goto(`${base}/staff.html`, { waitUntil: 'networkidle' });
  await Promise.all([
    page.waitForURL('**/register.html'),
    page.click('#register-link'),
  ]);
  await page.waitForSelector('#registration-closed:not([hidden])');
  const regState = await page.evaluate(() => ({
    closedVisible: !document.getElementById('registration-closed')?.hidden,
    closedText: document.getElementById('registration-closed')?.textContent?.trim() ?? '',
    formHidden: Boolean(document.getElementById('register-form')?.hidden),
  }));
  check('staff register link opens closed registration status page with hidden form',
    regState.closedVisible && regState.closedText.includes('L’inscription en ligne n’est pas disponible.')
      && regState.formHidden && errors.length === 0,
    JSON.stringify({ regState, errors }));
  await context.close();
}
// #51, #52, #57: accessible >=44x44 tap targets, >=16px notices / >=14px fine print, and clean print chrome across 5 widths.
for (const width of [320, 390, 768, 1024, 1440]) {
  for (const route of ['/', '/patient.html', '/professionnel.html', '/agent.html', '/documents.html', '/connexion.html', '/staff.html', '/register.html', '/intake.html?lang=fr']) {
    const { context, page, errors } = await pageAt(width, 900, route);
    const ux = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth - innerWidth;
      const targets = [...document.querySelectorAll('header nav a, header .lang a, #theme-select, #lang, summary, .mcp-snippet-head .small-button')]
        .filter((el) => {
          const s = getComputedStyle(el);
          return s.display !== 'none' && s.visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
        })
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { tag: el.tagName, id: el.id || el.textContent.trim().slice(0, 20), w: Math.round(r.width), h: Math.round(r.height) };
        });
      const smallTargets = targets.filter((t) => t.w < 44 || t.h < 44);
      const noticeNodes = [...document.querySelectorAll('.notice-inline, #validation-notice, #non-urgent-notice, .safety, .entrances a > span:not(.entrance-arrow), .flow-step p')]
        .filter((el) => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0);
      const smallNotices = noticeNodes
        .map((el) => ({ cls: el.id || el.className, px: parseFloat(getComputedStyle(el).fontSize) }))
        .filter((entry) => entry.px < 16);
      const fineNodes = [...document.querySelectorAll('.fine, .footer, .eyebrow, .lang a')]
        .filter((el) => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0);
      const smallFine = fineNodes
        .map((el) => ({ cls: el.className || el.tagName, px: parseFloat(getComputedStyle(el).fontSize) }))
        .filter((entry) => entry.px < 14);
      return { overflow, smallTargets, smallNotices, smallFine };
    });
    const lightAudit = route === '/agent.html' ? { failures: [] } : await auditRenderedContrast(page);
    check(`${route} ${width}px no overflow, >=44px targets, >=16px notices, >=14px fine print and contrast`,
      ux.overflow <= 1 && ux.smallTargets.length === 0 && ux.smallNotices.length === 0 && ux.smallFine.length === 0
        && lightAudit.failures.length === 0 && errors.length === 0,
      JSON.stringify({ ux, contrast: lightAudit.failures.slice(0, 2), errors }));
    await context.close();
  }
}

// /intake.html pre-form entry: 5 widths, 8 locales, callable 911/811, contrast, and 3 distinct lookup states.
{
  const { context, page, errors } = await pageAt(1440, 900, '/intake.html?lang=fr');
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const metrics = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - innerWidth,
      valTop: document.getElementById('validation-notice')?.getBoundingClientRect().top ?? 9999,
      safeTop: document.getElementById('non-urgent-notice')?.getBoundingClientRect().top ?? 9999,
      formTop: document.getElementById('lookup-form')?.getBoundingClientRect().top ?? -1,
      hintVisible: Boolean(document.getElementById('search-hint')?.getBoundingClientRect().height > 0),
      has911: Boolean(document.querySelector('#non-urgent-notice a[href="tel:911"]')),
      has811: Boolean(document.querySelector('#non-urgent-notice a[href="tel:811"]')),
      hasOption1: (document.getElementById('non-urgent-notice')?.textContent ?? '').includes('option 1'),
    }));
    check(`intake ${width}px no overflow`, metrics.overflow <= 1, String(metrics.overflow));
    check(`intake ${width}px notices, hint and callable 911/811 above form`,
      metrics.valTop < metrics.formTop && metrics.safeTop < metrics.formTop
        && metrics.hintVisible && metrics.has911 && metrics.has811 && metrics.hasOption1,
      JSON.stringify(metrics));
  }
  const lightAudit = await auditRenderedContrast(page);
  check('intake light contrast', lightAudit.failures.length === 0, JSON.stringify(lightAudit.failures.slice(0, 3)));
  await page.selectOption('#theme-select', 'dark');
  await page.waitForTimeout(100);
  const darkAudit = await auditRenderedContrast(page);
  check('intake dark contrast', darkAudit.failures.length === 0, JSON.stringify(darkAudit.failures.slice(0, 3)));
  await page.selectOption('#theme-select', 'system');
  for (const locale of ['fr', 'en', 'vi', 'zh-Hans', 'zh-Hant', 'es', 'el', 'it']) {
    await page.selectOption('#lang', locale);
    check(`intake ${locale} sets html lang and tel:911/811`,
      await page.getAttribute('html', 'lang') === locale
        && await page.locator('#non-urgent-notice a[href="tel:911"]').count() === 1
        && await page.locator('#non-urgent-notice a[href="tel:811"]').count() === 1);
  }
  await page.selectOption('#lang', 'fr');
  check('intake local check has no runtime errors before simulated abort', errors.length === 0, errors.join(' | '));
  let mode = 'empty';
  await context.route('**/relay/v1/directory**', (route) => {
    if (mode === 'abort') return route.abort().catch(() => {});
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, pharmacies: [], hasMore: false }),
    });
  });
  await page.fill('#search', '');
  await page.click('#lookup-submit');
  await page.waitForSelector('#lookup-error:not([hidden])');
  const emptyText = (await page.locator('#lookup-error').textContent()).trim();
  mode = 'nomatch';
  await page.fill('#search', 'zzz-no-such-pharmacy');
  await page.click('#lookup-submit');
  await page.waitForFunction((prev) => {
    const node = document.querySelector('#lookup-error');
    return Boolean(node && !node.hidden && node.textContent.trim().length > 0 && node.textContent.trim() !== prev);
  }, emptyText);
  const noMatchText = (await page.locator('#lookup-error').textContent()).trim();
  mode = 'abort';
  await page.fill('#search', '');
  await page.click('#lookup-submit');
  await page.waitForFunction((prev) => {
    const node = document.querySelector('#lookup-error');
    return Boolean(node && !node.hidden && node.textContent.trim().length > 0 && node.textContent.trim() !== prev);
  }, noMatchText);
  const errorText = (await page.locator('#lookup-error').textContent()).trim();
  check('intake empty, no-match and temporary-error states are distinct with phone fallback',
    emptyText.includes('Aucune pharmacie n’est affichée pour le moment')
      && noMatchText.includes('Aucune pharmacie trouvée')
      && errorText.includes('La recherche est temporairement indisponible')
      && [emptyText, noMatchText, errorText].every((text) => text.toLowerCase().endsWith('appelez votre pharmacie à son numéro habituel.'))
      && new Set([emptyText, noMatchText, errorText]).size === 3,
    JSON.stringify({ emptyText, noMatchText, errorText }));
  check('intake simulated abort causes no uncaught runtime errors',
    errors.every((entry) => entry.includes('/relay/v1/directory')), errors.join(' | '));
  await context.close();
}

// Fictional browser regression for #50 pagination 503 failure, visible #more-error alert, localization, and retry clearing.
{
  const { context, page } = await pageAt(390, 900, '/intake.html?lang=fr');
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  let offsetTwoCalls = 0;
  const pageOne = [
    { id: 'fictive-1', name: 'Pharmacie Fictive Un', address: '1 rue Test', city: 'Montréal', phone: '5145550101', timezone: 'America/Toronto', key: null },
    { id: 'fictive-2', name: 'Pharmacie Fictive Deux', address: '2 rue Test', city: 'Laval', phone: '4505550102', timezone: 'America/Toronto', key: null },
  ];
  const pageTwo = [
    { id: 'fictive-3', name: 'Pharmacie Fictive Trois', address: '3 rue Test', city: 'Québec', phone: '4185550103', timezone: 'America/Toronto', key: null },
  ];
  await context.route('**/relay/v1/directory**', (route) => {
    const reqUrl = new URL(route.request().url());
    const offset = Number(reqUrl.searchParams.get('offset') ?? '0');
    if (offset === 0) {
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, pharmacies: pageOne, hasMore: true }),
      });
    }
    offsetTwoCalls += 1;
    if (offsetTwoCalls === 1) {
      return route.fulfill({
        status: 503, contentType: 'application/json',
        body: JSON.stringify({ ok: false, code: 'relay-unavailable' }),
      });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, pharmacies: pageTwo, hasMore: false }),
    });
  });
  await page.click('#lookup-submit');
  await page.waitForSelector('#view-confirm:not([hidden])');
  check('intake pagination starts with 2 cards and visible show-more button',
    (await page.locator('#pharmacy-list li').count()) === 2
      && (await page.locator('#more-pharmacies').isVisible()));
  await page.click('#more-pharmacies');
  await page.waitForSelector('#more-error:not([hidden])');
  const failState = await page.evaluate(() => {
    const alert = document.getElementById('more-error');
    const lookupAlert = document.getElementById('lookup-error');
    return {
      confirmVisible: !document.getElementById('view-confirm')?.hidden,
      cardCount: document.querySelectorAll('#pharmacy-list li').length,
      moreVisible: !document.getElementById('more-pharmacies')?.hidden,
      moreErrorVisible: Boolean(alert && !alert.hidden && alert.getBoundingClientRect().height > 0),
      moreRole: alert?.getAttribute('role') ?? '',
      moreText: alert?.textContent?.trim() ?? '',
      lookupHidden: Boolean(lookupAlert?.hidden),
    };
  });
  check('intake pagination 503 keeps results visible and shows #more-error alert with phone fallback',
    failState.confirmVisible && failState.cardCount === 2 && failState.moreVisible
      && failState.moreErrorVisible && failState.moreRole === 'alert'
      && failState.moreText.includes('La recherche est temporairement indisponible')
      && failState.moreText.toLowerCase().endsWith('appelez votre pharmacie à son numéro habituel.')
      && failState.lookupHidden,
    JSON.stringify(failState));
  await page.selectOption('#lang', 'en');
  const enMoreError = (await page.locator('#more-error').textContent()).trim();
  await page.selectOption('#lang', 'fr');
  const frMoreError = (await page.locator('#more-error').textContent()).trim();
  check('intake pagination alert re-localizes cleanly across language switches',
    enMoreError.includes('Search is temporarily unavailable')
      && enMoreError.toLowerCase().endsWith('call your pharmacy at its usual number.')
      && frMoreError.includes('La recherche est temporairement indisponible'),
    JSON.stringify({ enMoreError, frMoreError }));
  await page.click('#more-pharmacies');
  await page.waitForFunction(() => document.querySelectorAll('#pharmacy-list li').length === 3);
  const retryState = await page.evaluate(() => ({
    cardCount: document.querySelectorAll('#pharmacy-list li').length,
    moreHidden: Boolean(document.getElementById('more-pharmacies')?.hidden),
    moreErrorHidden: Boolean(document.getElementById('more-error')?.hidden),
    moreErrorText: document.getElementById('more-error')?.textContent ?? '',
  }));
  check('intake pagination retry appends results, clears #more-error and hides show-more',
    retryState.cardCount === 3 && retryState.moreHidden && retryState.moreErrorHidden && retryState.moreErrorText === '',
    JSON.stringify(retryState));
  check('intake pagination test had no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await context.close();
}

// Fictional browser regression for #50 missing verification key: warning preserved, continuation blocked.
{
  const { context, page, errors } = await pageAt(390, 900, '/intake.html?lang=fr');
  await context.route('**/relay/v1/directory**', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({
      ok: true,
      pharmacies: [{
        id: 'fictive-nokey', name: 'Pharmacie Fictive Sans Clé', address: '10 rue Test',
        city: 'Montréal', phone: '5145550199', timezone: 'America/Toronto', key: null,
      }],
      hasMore: false,
    }),
  }));
  await page.click('#lookup-submit');
  await page.waitForSelector('#key-error:not([hidden])');
  const beforeForce = await page.evaluate(() => ({
    confirmVisible: !document.getElementById('view-confirm')?.hidden,
    cardCount: document.querySelectorAll('#pharmacy-list li').length,
    keyText: document.getElementById('key-error')?.textContent?.trim() ?? '',
    submitDisabled: Boolean(document.getElementById('confirm-submit')?.disabled),
    backDisabled: Boolean(document.getElementById('confirm-back')?.disabled),
    priorHidden: Boolean(document.getElementById('view-prior')?.hidden),
    formHidden: Boolean(document.getElementById('view-form')?.hidden),
  }));
  // Even if the disabled button is force-enabled and clicked in DOM, startCase must preserve keyMismatch.
  await page.evaluate(() => {
    const btn = document.getElementById('confirm-submit');
    if (btn) { btn.disabled = false; btn.click(); }
  });
  await page.waitForTimeout(50);
  const afterForce = await page.evaluate(() => ({
    keyText: document.getElementById('key-error')?.textContent?.trim() ?? '',
    priorHidden: Boolean(document.getElementById('view-prior')?.hidden),
    formHidden: Boolean(document.getElementById('view-form')?.hidden),
  }));
  check('intake missing key displays key warning, disables continue, and never falls back to false no-match',
    beforeForce.confirmVisible && beforeForce.cardCount === 1
      && beforeForce.keyText.includes('empreinte réelle')
      && beforeForce.keyText.toLowerCase().endsWith('appelez la pharmacie à son numéro habituel.')
      && !beforeForce.keyText.includes('Aucune pharmacie trouvée')
      && beforeForce.submitDisabled && !beforeForce.backDisabled
      && beforeForce.priorHidden && beforeForce.formHidden
      && afterForce.keyText === beforeForce.keyText && afterForce.priorHidden && afterForce.formHidden
      && errors.length === 0,
    JSON.stringify({ beforeForce, afterForce, errors }));
  await context.close();
}

for (const route of ['/patient.html', '/professionnel.html', '/documents.html', '/intake.html?lang=fr']) {
  const { context, page } = await pageAt(390, 900, route);
  if (await page.locator('#theme-select').count()) {
    await page.selectOption('#theme-select', 'dark');
    await page.waitForTimeout(100);
    const darkAudit = await auditRenderedContrast(page);
    check(`${route} 390px dark contrast passes`, darkAudit.failures.length === 0, JSON.stringify(darkAudit.failures.slice(0, 2)));
  }
  await page.emulateMedia({ media: 'print', colorScheme: 'dark', reducedMotion: 'reduce' });
  const printChrome = await page.evaluate(() => {
    const hidden = [...document.querySelectorAll('.theme-control, .lang, nav, button, select, .button')]
      .map((el) => ({ sel: el.className || el.tagName, display: getComputedStyle(el).display }));
    const visibleBrand = document.querySelector('.mark, .brand');
    const visibleH1 = document.querySelector('h1');
    return {
      allChromeHidden: hidden.every((item) => item.display === 'none'),
      badChrome: hidden.filter((item) => item.display !== 'none'),
      brandVisible: Boolean(visibleBrand && getComputedStyle(visibleBrand).display !== 'none'),
      h1Visible: Boolean(visibleH1 && getComputedStyle(visibleH1).display !== 'none'),
      bg: getComputedStyle(document.documentElement).backgroundColor,
    };
  });
  check(`${route} 390px print hides interactive chrome and keeps brand/heading on white`,
    printChrome.allChromeHidden && printChrome.brandVisible && printChrome.h1Visible && /255, 255, 255/.test(printChrome.bg),
    JSON.stringify(printChrome));
  if (route.startsWith('/intake')) {
    const field = page.locator('#search');
    const label = page.locator('label[for="search"]');
    const notice = page.locator('#non-urgent-notice');
    check('printed intake omits search controls and retains safety numbers',
      await field.isHidden() && await label.isHidden() && await notice.isVisible()
        && /911/.test(await notice.innerText()) && /811/.test(await notice.innerText()));
    await page.emulateMedia({ media: 'screen' });
    check('intake search is available on screen', await field.isVisible() && await label.isVisible());
  }
  if (route === '/patient.html') {
    const safety = page.locator('.safety');
    check('printed patient retains visible 911, 811 and pharmacy guidance without a disclosure',
      await safety.isVisible() && (await page.locator('details').count()) === 0
        && /911/.test(await safety.innerText()) && /811/.test(await safety.innerText()));
  }
  if (route === '/patient.html' || route.startsWith('/intake')) {
    await page.emulateMedia({ media: 'print' });
    for (const format of ['A4', 'Letter']) {
      const pdf = await page.pdf({ format, margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' } });
      // Chromium emits one uncompressed page dictionary per printed sheet.
      const sheets = pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length;
      check(`${route} prints on one ${format} sheet`, sheets === 1, String(sheets));
    }
  }
  await context.close();
}
// No-JS explanation remains readable.
{
  const { context, page } = await pageAt(390, 900, '/documents.html', { javaScriptEnabled: false });
  check('comment page readable without JavaScript', (await page.locator('body').textContent()).includes('Confidentialité et droits'));
  await context.close();
}

// W2-01b: public theme matrix. The choice is local to the browser, so a reload is the only input.
for (const width of [1440, 390, 320]) {
  for (const route of ['/', '/patient.html', '/professionnel.html', '/register.html']) {
    const { context, page, errors } = await pageAt(width, 900, route);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const lightContrast = await auditRenderedContrast(page);
    check(`${route} ${width}px light contrast`, lightContrast.failures.length === 0,
      JSON.stringify(lightContrast.failures.slice(0, 3)));
    const lightRing = await focusRingContrast(page, '#theme-select');
    check(`${route} ${width}px light theme focus ring`, lightRing.ok, JSON.stringify(lightRing));
    await page.selectOption('#theme-select', 'dark');
    await page.waitForTimeout(100);
    const dark = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      stored: localStorage.getItem('pharmasoins:theme'),
      background: getComputedStyle(document.documentElement).backgroundColor,
      overflow: document.documentElement.scrollWidth - innerWidth,
      label: document.querySelector('label.theme-control .visually-hidden')?.textContent?.trim(),
      options: Array.from(document.querySelectorAll('#theme-select option')).map((option) => option.textContent.trim()),
    }));
    check(`${route} ${width}px dark theme applies`, dark.theme === 'dark' && dark.stored === 'dark', JSON.stringify(dark));
    check(`${route} ${width}px dark has no overflow`, dark.overflow <= 1, String(dark.overflow));
    check(`${route} ${width}px theme control is named in French`,
      dark.label === 'Thème' && dark.options.join(',') === 'Comme mon appareil,Clair,Sombre', JSON.stringify(dark));
    const contrast = await auditRenderedContrast(page);
    check(`${route} ${width}px dark contrast`, contrast.failures.length === 0, JSON.stringify(contrast.failures.slice(0, 3)));
    const ring = await focusRingContrast(page, '#theme-select');
    check(`${route} ${width}px theme focus ring`, ring.ok, JSON.stringify(ring));
    await page.reload({ waitUntil: 'networkidle' });
    check(`${route} ${width}px theme survives reload`,
      await page.evaluate(() => document.documentElement.dataset.theme) === 'dark');
    await page.emulateMedia({ media: 'print', colorScheme: 'dark', reducedMotion: 'reduce' });
    const print = await page.evaluate(() => ({
      ink: getComputedStyle(document.documentElement).getPropertyValue('--ink').trim(),
      paper: getComputedStyle(document.documentElement).getPropertyValue('--paper').trim(),
      background: getComputedStyle(document.documentElement).backgroundColor,
      home: (() => {
        const node = document.querySelector('.home');
        if (!node) return null;
        const style = getComputedStyle(node);
        return { ink: style.color, background: style.backgroundColor };
      })(),
    }));
    check(`${route} ${width}px print stays light`,
      ['#192f40', '#182c46'].includes(print.ink) && /fff/i.test(print.paper)
        && /255, 255, 255/.test(print.background)
        && (!print.home || (print.home.ink === 'rgb(25, 47, 64)' && /255, 255, 255/.test(print.home.background))),
      JSON.stringify(print));
    await page.emulateMedia({ media: 'screen', colorScheme: 'light', reducedMotion: 'reduce' });
    await page.selectOption('#theme-select', 'system');
    const reset = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      value: document.getElementById('theme-select')?.value,
      background: getComputedStyle(document.body).backgroundColor,
    }));
    check(`${route} ${width}px theme control resets to system`,
      reset.theme === 'system' && reset.value === 'system'
        && ['rgb(255, 255, 255)', 'rgb(243, 246, 248)'].includes(reset.background)
        && errors.length === 0,
      JSON.stringify({ reset, errors }));
    await context.close();
  }
}

// documents.html is intentionally script-free; it follows the OS preference without a control.
for (const width of [1440, 390, 320]) {
  const { context, page, errors } = await pageAt(width, 900, '/documents.html');
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.waitForTimeout(100);
  const dark = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme ?? null,
    scripts: document.querySelectorAll('script').length,
    select: document.querySelectorAll('select').length,
    background: getComputedStyle(document.body).backgroundColor,
    color: getComputedStyle(document.body).color,
    overflow: document.documentElement.scrollWidth - innerWidth,
  }));
  check(`/documents.html ${width}px system dark without script`,
    dark.theme === null && dark.scripts === 0 && dark.select === 0
      && dark.background === 'rgb(11, 20, 27)' && dark.color === 'rgb(230, 238, 246)'
      && dark.overflow <= 1, JSON.stringify(dark));
  const contrast = await auditRenderedContrast(page);
  check(`/documents.html ${width}px system dark contrast`, contrast.failures.length === 0,
    JSON.stringify(contrast.failures.slice(0, 3)));
  check(`/documents.html ${width}px no runtime errors`, errors.length === 0, errors.join(' | '));
  await page.emulateMedia({ media: 'print', colorScheme: 'dark', reducedMotion: 'reduce' });
  const print = await page.evaluate(() => ({
    ink: getComputedStyle(document.documentElement).getPropertyValue('--ink').trim(),
    background: getComputedStyle(document.documentElement).backgroundColor,
  }));
  check(`/documents.html ${width}px print stays light`,
    ['#192f40', '#182c46'].includes(print.ink) && /255, 255, 255/.test(print.background), JSON.stringify(print));
  await page.emulateMedia({ media: 'screen', colorScheme: 'light', reducedMotion: 'reduce' });
  await page.waitForTimeout(100);
  const light = await page.evaluate(() => ({
    background: getComputedStyle(document.body).backgroundColor,
    color: getComputedStyle(document.body).color,
  }));
  check(`/documents.html ${width}px OS light stays light`,
    light.background === 'rgb(255, 255, 255)' && light.color === 'rgb(25, 47, 64)', JSON.stringify(light));
  await context.close();
}

// Registration must stay closed and silent when client-config is pending, normal, delayed or failing.
{
  for (const scenario of ['pending', 'normal', 'delayed', 'failed']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const calls = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && /\/registration-(requests|voice)/.test(request.url())) {
        calls.push(request.url());
      }
    });
    await page.route('**/relay/v1/client-config', async (route) => {
      if (scenario === 'failed') return route.abort().catch(() => {});
      if (scenario === 'pending') {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, registration: 'closed-synthetic-only' }) }).catch(() => {});
      }
      if (scenario === 'delayed') await new Promise((resolve) => setTimeout(resolve, 800));
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, registration: 'closed-synthetic-only' }),
      });
    });
    await page.goto(`${base}/register.html`, { waitUntil: 'domcontentloaded' });
    if (scenario === 'pending') await page.waitForTimeout(200);
    else await page.waitForTimeout(1200);
    await page.evaluate(() => document.getElementById('register-form')?.requestSubmit());
    if (scenario !== 'pending') await page.waitForTimeout(800);
    const state = await page.evaluate(() => ({
      formHidden: document.getElementById('register-form')?.hidden === true,
      closedVisible: document.getElementById('registration-closed')?.hidden === false,
      voiceDisabled: document.getElementById('r-voice')?.disabled === true
        || document.getElementById('r-voice') === null,
    }));
    check(`register ${scenario} config keeps the form closed and sends nothing`,
      state.formHidden && state.closedVisible && state.voiceDisabled && calls.length === 0,
      JSON.stringify({ state, calls }));
    await context.close();
  }
}

// Fixture-mode location removal clears the advisory position before any submission.
{
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
    geolocation: { latitude: 45.5019, longitude: -73.5674 },
    permissions: ['geolocation'],
  });
  const page = await context.newPage();
  const postedBodies = [];
  await page.route('**/relay/v1/registration-requests', async (route) => {
    const body = route.request().postDataJSON();
    postedBodies.push(body);
    await route.fulfill({
      status: 201, contentType: 'application/json',
      body: JSON.stringify({ ok: true, reference: 'reg_fictif_local', status: 'pending' }),
    });
  });
  await page.route('**/relay/v1/client-config', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, registration: 'synthetic-fixtures' }),
  }));
  await page.goto(`${base}/register.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#register-form:not([hidden])');
  await page.click('#r-geo');
  await page.waitForSelector('#r-geo-remove:not([hidden])');
  await page.click('#r-geo-remove');
  const removed = await page.evaluate(() => ({
    status: document.getElementById('r-geo-status')?.textContent ?? '',
    removeHidden: document.getElementById('r-geo-remove')?.hidden === true,
    addEnabled: document.getElementById('r-geo')?.disabled === false,
  }));
  await page.evaluate(() => {
    const set = (id, value) => {
      const node = document.getElementById(id);
      if (!node) return;
      node.value = value;
      node.dispatchEvent(new Event('input', { bubbles: true }));
      node.dispatchEvent(new Event('change', { bubbles: true }));
    };
    set('r-name', 'Pharmacie Fictive Locale');
    set('r-address', '1 rue Fictive');
    set('r-city', 'Montreal Fictif');
    set('r-postal', 'H0H 0H0');
    set('r-phone', '5145550105');
    set('r-owner', 'Proprietaire Fictif');
    set('r-representative', 'Representant Fictif');
    set('r-role', 'proprietaire');
    for (const id of ['r-consent', 'r-terms', 'r-fallback', 'r-authority']) {
      const box = document.getElementById(id);
      if (box) { box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); }
    }
    document.getElementById('register-form')?.requestSubmit();
  });
  await page.waitForTimeout(800);
  check('a mocked location is removable and omitted after removal',
    /retir/i.test(removed.status) && removed.removeHidden && removed.addEnabled
      && postedBodies.length === 1 && !Object.prototype.hasOwnProperty.call(postedBodies[0] ?? {}, 'geo'),
    JSON.stringify({ removed, posted: postedBodies.length, hasGeo: Object.prototype.hasOwnProperty.call(postedBodies[0] ?? {}, 'geo') }));
  await context.close();
}

await browser.close();
server.close();
const failed = results.filter((result) => !result.ok);
console.log(JSON.stringify({ checks: results.length, failed: failed.length, failures: failed }, null, 2));
process.exitCode = failed.length ? 1 : 0;
