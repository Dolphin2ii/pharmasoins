import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { ALLOWED_HOSTS } from '../scripts/intake.mjs';

const site = await fs.readFile(new URL('../site/site.js', import.meta.url), 'utf8');
const writer = await fs.readFile(new URL('../site/writer.js', import.meta.url), 'utf8');
function element(value = '') {
  return { value, textContent: '', hidden: false, disabled: false, required: false, files: [], type: 'password', checked: true,
    handlers: {}, addEventListener(name, handler) { this.handlers[name] = handler; },
    setAttribute() {}, removeAttribute() {}, classList: { add() {}, remove() {} }, reportValidity: () => true };
}
function fixture() {
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  return { get, document: { getElementById: get, querySelector: (id) => get(id.slice(1)), querySelectorAll: () => [] } };
}

test('base facts render aggregates without echoing operational content or claiming clinical readiness', async () => {
  const { get, document } = fixture();
  vm.runInNewContext(site, { document, navigator: {}, Intl, Date, AbortSignal,
    fetch: async () => ({ ok: true, json: async () => ({ officialDocuments: 3, sourceSegments: 9, candidateCount: 2, proposals: 1,
      sharedClinicalReady: true, sourceVersion: 2, updatedAt: '2026-10-29T12:00:00Z',
      pipeline: { status: 'failed', lastCompletedAt: '2026-10-29T12:00:00Z', criticalStages: 2, degradedStages: 1, totalStages: 6, error: 'PRIVATE patient.pdf' },
      reviewedCoverage: { status: 'reported', total: 10, unknown: 8, reviewed: 2 }, independentSourceNeeds: 1 }) }) });
  await new Promise(setImmediate);
  assert.equal(get('base-version').textContent, 'Version 2');
  assert.equal(get('pipeline-stages').textContent, '2 échecs · 1 dégradées / 6');
  assert.match(get('pipeline-date').textContent, /Cycle en échec/);
  assert.equal(get('coverage-unknown').textContent, '8 / 10');
  assert.equal(get('independent-needs').textContent, '1');
  assert.doesNotMatch(get('status-message').textContent, /prête|validés/);
  assert.doesNotMatch(get('pipeline-date').textContent, /PRIVATE|patient/);
  const html = await fs.readFile(new URL('../site/index.html', import.meta.url), 'utf8');
  assert.match(html, /État documentaire de la base/);
  assert.match(html, /Étapes en échec ou dégradées/);
  assert.match(html, /pas une validation clinique/);
  assert.match(html, /50 Mo \(50 MiB\) maximum/);
  assert.match(html, /réclamation réellement transmise ou payée sont distincts/);
});

test('pipeline aggregates distinguish critical from degraded and do not render an incomplete old shape', async () => {
  const { get, document } = fixture();
  vm.runInNewContext(site, { document, navigator: {}, Intl, Date, AbortSignal,
    fetch: async () => ({ ok: true, json: async () => ({ officialDocuments: 1, sourceSegments: 1, candidateCount: 0, proposals: 0,
      sharedClinicalReady: false, updatedAt: '2026-10-29T12:00:00Z',
      pipeline: { status: 'degraded', lastCompletedAt: '2026-10-29T12:00:00Z', criticalStages: 0, degradedStages: 2, totalStages: 6 } }) }) });
  await new Promise(setImmediate);
  assert.equal(get('pipeline-stages').textContent, '0 échecs · 2 dégradées / 6');
  assert.match(get('pipeline-date').textContent, /Cycle dégradé/);
  const legacy = fixture();
  vm.runInNewContext(site, { document: legacy.document, navigator: {}, Intl, Date, AbortSignal,
    fetch: async () => ({ ok: true, json: async () => ({ officialDocuments: 1, sourceSegments: 1, candidateCount: 0, proposals: 0,
      sharedClinicalReady: false, updatedAt: '2026-10-29T12:00:00Z',
      pipeline: { status: 'completed', lastCompletedAt: '2026-10-29T12:00:00Z', degradedStages: 0, totalStages: 6 } }) }) });
  await new Promise(setImmediate);
  assert.equal(legacy.get('pipeline-stages').textContent, '');
  assert.doesNotMatch(legacy.get('pipeline-date').textContent, /Cycle (?:terminé|dégradé|en échec)/);
});

test('status only renders genuine nonnegative aggregate counts, never upgrades clinical coverage', async () => {
  const { get, document } = fixture();
  vm.runInNewContext(site, { document, navigator: {}, Intl, Date, AbortSignal,
    fetch: async () => ({ ok: true, json: async () => ({ officialDocuments: 12, sourceSegments: 30, candidateCount: 7, proposals: 3, sharedClinicalReady: false, updatedAt: '2026-10-29T12:00:00Z' }) }) });
  await new Promise(setImmediate);
  assert.equal(get('count-documents').textContent, '12');
  assert.match(get('status-message').textContent, /La disponibilité documentaire ne démontre pas une préparation à l’usage clinique/);
  assert.match(get('status-message').textContent, /pharmacien doit en évaluer l’applicabilité/);
  assert.doesNotMatch(get('status-message').textContent, /Aucune référence|encore vide|aucune preuve/i);
  assert.match(get('status-date').textContent, /heure du Québec/);
});

test('unavailable and malformed status leave totals unknown', async () => {
  for (const response of [{ ok: false }, { ok: true, json: async () => ({ officialDocuments: -1 }) }]) {
    const { get, document } = fixture();
    get('count-documents').textContent = '—';
    vm.runInNewContext(site, { document, navigator: {}, Intl, Date, AbortSignal, fetch: async () => response });
    await new Promise(setImmediate);
    assert.equal(get('count-documents').textContent, '—');
    assert.match(get('status-message').textContent, /Aucun total/);
  }
});

function writerFixture(fetch) {
  const fixtureData = fixture();
  fixtureData.get('kind').value = 'file';
  vm.runInNewContext(writer, { document: fixtureData.document, Intl, URL, URLSearchParams, TextEncoder, btoa, fetch, TypeError, SyntaxError });
  return fixtureData;
}
const submit = (get) => get('drop').handlers.submit({ preventDefault() {} });

test('writer modes expose only their applicable required field', () => {
  const { get } = writerFixture();
  get('kind').value = 'url';
  get('kind').handlers.change();
  assert.equal(get('url').required, true);
  assert.equal(get('file').disabled, true);
  assert.equal(get('text-row').hidden, true);
});

test('writer preserves authenticated raw-body API and UTF-8 passwords', async () => {
  let request;
  const { get } = writerFixture(async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ slug: 'source-test' }) };
  });
  get('kind').value = 'text';
  get('kind').handlers.change();
  get('text').value = 'Source publique';
  get('password').value = 'clé privée';
  await submit(get);
  assert.match(request.url, /kind=text&noPatientData=true/);
  assert.equal(request.options.body, 'Source publique');
  assert.equal(Buffer.from(request.options.headers.Authorization.slice(6), 'base64').toString(), 'owner:clé privée');
  assert.match(get('result').textContent, /Brouillon reçu/);
  assert.match(get('result').textContent, /privé en mémoire de travail/);
  assert.match(get('result').textContent, /ni acceptation ni publication/);
  assert.doesNotMatch(get('result').textContent, /approuv|humanisé|vérifié par un pharmacien/i);
  assert.equal(get('password').value, '');
  assert.equal(get('confirm').checked, false);
  assert.equal(get('submit').disabled, false);
});

test('writer blocks patient-data consent failures, oversize and unofficial links before transmission', async () => {
  for (const mode of ['consent', 'oversize', 'url']) {
    let called = false;
    const { get } = writerFixture(async () => { called = true; });
    if (mode === 'url') {
      get('kind').value = 'url';
      get('url').value = 'https://opq.org.attacker.example/source';
    } else {
      get('file').files = [{ name: 'source.pdf', size: mode === 'oversize' ? 50 * 1024 * 1024 + 1 : 20 }];
      if (mode === 'consent') get('confirm').checked = false;
    }
    await submit(get);
    assert.equal(called, false);
    assert.match(get('result').className, /error/);
  }
});

test('writer allows files through 50 MiB but retains the 8 MiB UTF-8 text limit', async () => {
  for (const size of [8 * 1024 * 1024 + 1, 50 * 1024 * 1024]) {
    let request;
    const { get } = writerFixture(async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ slug: 'large-source' }) };
    });
    const file = { name: 'source.pdf', size };
    get('file').files = [file];
    await submit(get);
    assert.equal(request.options.body, file);
    assert.match(request.url, /kind=file/);
  }
  for (const mode of ['text']) {
    let called = false;
    const { get } = writerFixture(async () => { called = true; });
    get('kind').value = mode;
    get(mode).value = 'é'.repeat(4 * 1024 * 1024 + 1);
    get('contribution-kind').value = 'reference';
    await submit(get);
    assert.equal(called, false);
    assert.match(get('result').textContent, /8 Mo/);
  }
});

test('writer reports server size rejection for the selected mode', async () => {
  for (const mode of ['file', 'text', 'contribution']) {
    const { get } = writerFixture(async () => ({ ok: false, status: 413 }));
    get('kind').value = mode;
    get('file').files = [{ name: 'source.pdf', size: 20 }];
    get('text').value = 'Source publique';
    get('contribution').value = 'Extrait professionnel';
    get('contribution-kind').value = 'reference';
    await submit(get);
    assert.match(get('result').textContent, mode === 'file' ? /50 Mo/ : mode === 'contribution' ? /128 Ko/ : /8 Mo/);
  }
});

test('contributions enforce 2–30000 trimmed characters and 128 KiB JSON payloads', async () => {
  for (const text of ['a', 'a'.repeat(30001), '\u0001'.repeat(30000)]) {
    let called = false;
    const { get } = writerFixture(async () => { called = true; });
    get('kind').value = 'contribution';
    get('contribution').value = text;
    get('contribution-kind').value = 'reference';
    await submit(get);
    assert.equal(called, false);
    assert.match(get('result').textContent, text.startsWith('\u0001') ? /128 Ko/ : /2 à 30 000 caractères/);
  }
  for (const length of [2, 30000]) {
    let called = false;
    const { get } = writerFixture(async () => {
      called = true;
      return { ok: true, json: async () => ({ slug: 'excerpt' }) };
    });
    get('kind').value = 'contribution';
    get('contribution').value = 'a'.repeat(length);
    get('contribution-kind').value = 'reference';
    await submit(get);
    assert.equal(called, true);
  }
});

test('contributions require separate consent and send owner-authenticated JSON for review', async () => {
  let request;
  const { get } = writerFixture(async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ slug: 'contribution-test' }) };
  });
  get('kind').value = 'contribution';
  get('kind').handlers.change();
  assert.equal(get('contribution').required, true);
  assert.equal(get('contribution-consent').required, true);
  assert.equal(get('text').disabled, true);
  get('contribution').value = 'Sujet professionnel à documenter';
  get('contribution-kind').value = 'knowledge-gap';
  get('contribution-source').value = 'https://www.opq.org/';
  get('contribution-consent').checked = false;
  await submit(get);
  assert.equal(request, undefined);
  assert.match(get('result').textContent, /consentement des participants/);
  get('contribution-consent').checked = true;
  await submit(get);
  assert.match(request.url, /kind=contribution&noPatientData=true/);
  assert.equal(request.options.headers['Content-Type'], 'application/octet-stream');
  assert.match(request.options.headers.Authorization, /^Basic /);
  assert.deepEqual(JSON.parse(request.options.body), {
    text: 'Sujet professionnel à documenter', consent: true, noPatientData: true,
    kind: 'knowledge-gap', sourceUrl: 'https://www.opq.org/',
  });
  assert.match(get('result').textContent, /ni acceptation ni publication/);
  get('kind').value = 'text';
  get('kind').handlers.change();
  assert.equal(get('contribution-consent').disabled, true);
  assert.equal(get('contribution-consent').required, false);
});

test('contributions reject unsupported subtype, unsafe URLs and missing privacy confirmation', async () => {
  for (const invalid of ['subtype', 'url', 'privacy']) {
    let called = false;
    const { get } = writerFixture(async () => { called = true; });
    get('kind').value = 'contribution';
    get('contribution').value = 'Référence professionnelle';
    get('contribution-kind').value = invalid === 'subtype' ? 'publish' : 'reference';
    get('contribution-source').value = invalid === 'url' ? 'javascript:alert(1)' : '';
    get('confirm').checked = invalid !== 'privacy';
    await submit(get);
    assert.equal(called, false);
    assert.match(get('result').className, /error/);
  }
});

test('writer explains auth failure without discarding source', async () => {
  const { get } = writerFixture(async () => ({ ok: false, status: 401 }));
  get('kind').value = 'text';
  get('text').value = 'Texte de référence';
  await submit(get);
  assert.match(get('result').textContent, /Mot de passe refusé/);
  assert.equal(get('text').value, 'Texte de référence');
  assert.equal(get('submit').disabled, false);
});

test('public pages retain review boundaries without exposing private paths or unrelated graphs', async () => {
  for (const name of ['index', 'writer']) {
    const html = await fs.readFile(new URL(`../site/${name}.html`, import.meta.url), 'utf8');
    assert.match(html, /lang="fr-CA"/);
    assert.doesNotMatch(html, /\/home\/miniclaw|trac-marketing|OriginTrail/);
    assert.doesNotMatch(html, /(?:src|href)="https?:\/\/[^\"]+\.(?:js|css|woff)/);
    const ids = [...html.matchAll(/\bid="([^\"]+)"/g)].map((match) => match[1]);
    assert.equal(new Set(ids).size, ids.length);
  }
  const html = await fs.readFile(new URL('../site/index.html', import.meta.url), 'utf8');
  assert.match(html, /contextGraphId vaut exactement aipharmagent/);
  assert.match(html, /Accès gratuit en lecture seule[\s\S]*jeton lecteur fourni en privé/);
  assert.match(html, /mémoire partagée permet de consulter des extraits de sources admissibles/);
  assert.match(html, /automatically curated; not human verified/);
  assert.match(html, /search_evidence puis get_evidence/);
  assert.match(html, /graphe est vide ou inaccessible/);
  assert.match(html, /Réclamacie[\s\S]*source complémentaire, non une référence officielle/);
  assert.match(html, /Authorization: Bearer/);
  assert.match(html, /acte permis[\s\S]*remboursement[\s\S]*transmise ou payée sont distincts/);
  assert.match(html, /publication dans la mémoire partagée est automatique et conditionnelle/);
  assert.match(html, /Une vérification humaine, lorsqu’elle existe, est distincte et liée au contenu exact/);
});

test('agent workflow keeps patient documents outside the knowledge service and bounds clinical actions', async () => {
  const html = await fs.readFile(new URL('../site/index.html', import.meta.url), 'utf8');
  const prompt = html.match(/<textarea id="prompt"[^>]*>([\s\S]*?)<\/textarea>/)[1];
  const instructions = await fs.readFile(new URL('../site/llms.txt', import.meta.url), 'utf8');
  assert.match(prompt, /llms\.txt/);
  assert.match(prompt, /aucune donnée patient dans les outils MCP ou le Web/);
  assert.match(prompt, /contextGraphId vaut exactement aipharmagent; sinon, arrête/);
  assert.match(prompt, /N’écris ni dans le graphe ni dans un dossier/);
  assert.match(prompt, /validation du pharmacien/);
  assert.match(html, /OCR relèvent d’une plateforme séparément autorisée/);
  assert.match(html, /aucun accès ne doit être présumé/);
  for (const text of [instructions]) {
    assert.match(text, /plateforme autorisée/);
    assert.match(text, /n’as pas accès à son contenu|n’avez pas accès à son contenu/);
    assert.match(text, /OCR/);
    assert.match(text, /validation du pharmacien/);
    assert.match(text, /date du service/);
    assert.match(text, /réclamation transmise ou payée sans confirmation/);
    assert.match(text, /connecteur d’agenda autorisé/);
    assert.match(text, /confirmation explicite avant toute écriture/);
    assert.match(text, /Jamais au graphe/);
    assert.match(text, /extraits de conversations soumis en contribution/);
    assert.match(text, /réglages sécurisés/);
  }
  const writerHtml = await fs.readFile(new URL('../site/writer.html', import.meta.url), 'utf8');
  assert.match(writerHtml, /Aucun document patient dans ce dépôt/);
  assert.match(writerHtml, /50 Mo maximum/);
  assert.match(writerHtml, /Document distant : 8 Mo maximum/);
  assert.match(writerHtml, /8 Mo maximum en UTF-8/);
  assert.match(writerHtml, /minlength="2" maxlength="30000"/);
  assert.match(writerHtml, /128 Ko avec les métadonnées/);
  assert.match(writerHtml, /writer\.js\?v=20261104-site-2/);
  assert.match(html, /site\.js\?v=20261104-site-2/);
  assert.match(html, /styles\.css\?v=20261104-comment-1/);
});

test('writer explains private draft, conditional automatic publication and distinct verification', async () => {
  const html = await fs.readFile(new URL('../site/writer.html', import.meta.url), 'utf8');
  assert.match(html, /<main id="main"[^>]*tabindex="-1"/);
  assert.match(html, /href="\/comment\.html#fonctionnement"/);
  assert.match(html, /reste d’abord privé en mémoire de travail/);
  assert.match(html, /ni accepté ni publié immédiatement/);
  assert.match(html, /publié automatiquement, sous des contrôles distincts/);
  assert.match(html, /automatically curated; not human verified/);
  assert.match(html, /organisé automatiquement, sans vérification humaine/);
  assert.match(html, /distincte, facultative et liée au contenu exact/);
  assert.match(html, /applicabilité clinique[^<]{0,80}moment de l’utilisation/);
  assert.match(html, /droits de réutilisation et doublons ou versions/);
  assert.match(html, /source indépendante doit corroborer son contenu et une révision humaine demeure requise/);
  assert.doesNotMatch(html, /Aucune publication automatique|approbation humaine nominative liée au contenu exact/);
});

test('three audience entrances resolve to native panels without collecting patient data', async () => {
  const html = await fs.readFile(new URL('../site/index.html', import.meta.url), 'utf8');
  for (const id of ['patient', 'professionnel', 'agent']) {
    assert.match(html, new RegExp(`href="#${id}"`));
    assert.match(html, new RegExp(`<section id="${id}"[^>]*aria-labelledby=`));
  }
  assert.match(html, /<h1[^>]*>La pharmacie,<br><span>adaptée à vos besoins\.<\/span><\/h1>/);
  assert.doesNotMatch(html, /en construction|en français|Instructions complètes · llms\.txt/i);
  assert.match(html, /Notre objectif :/);
  assert.match(html, /<dt>Serveur<\/dt>/);
  assert.match(html, /href="\/llms\.txt">Consignes pour votre agent/);
  assert.match(html, /Aucun accès aux informations confidentielles des patients\./);
  assert.match(html, /<textarea id="prompt"[^>]*>[^<]*\(Streamable HTTP\)/);
  assert.match(html, /<details><summary>Consulter les références<\/summary><p>La mémoire partagée permet de consulter des extraits de sources admissibles/);
  assert.match(html, /<svg[^>]*class="home-illustration"[^>]*aria-hidden="true"/);
  assert.doesNotMatch(html, /<(?:form|input)\b|href="\/patient(?!-demo\.html")|role="tab/);
  assert.match(html, /href="\/patient-demo\.html">Essayer le parcours fictif/);
  assert.match(html, /href="\/patient-demo\.html">Essayer le parcours fictif<\/a><\/p><p class="quiet">Démonstration fictive : aucun envoi ni rendez-vous réel\. N’y saisissez aucune information personnelle ou de santé réelle\.<\/p>/);
  const demoHtml = await fs.readFile(new URL('../site/patient-demo.html', import.meta.url), 'utf8');
  const demoJs = await fs.readFile(new URL('../site/patient-demo.js', import.meta.url), 'utf8');
  assert.match(demoHtml, /Démonstration fictive — aucune demande envoyée, aucun rendez-vous réel\./);
  assert.match(demoHtml, /connect-src 'none'/);
  assert.match(demoHtml, /form-action 'none'/);
  assert.doesNotMatch(demoHtml, /<(?:form|input)\b|contenteditable/i);
  assert.doesNotMatch(demoJs, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|sendBeacon)\b/);
  assert.match(html, /Préparer votre consultation/);
  assert.match(html, /Découvrez comment décrire votre besoin/);
  assert.match(html, /href="tel:911"/);
  assert.match(html, /href="tel:811"/);
  assert.match(html, /<details class="inventory"><summary>/);
  assert.match(html, /Sources en mémoire privée · non révisées/);
  assert.doesNotMatch(html, /<details[^>]*\bopen\b/);
  for (const match of html.matchAll(/href="#([^"]+)"/g)) {
    assert.ok(html.includes(`id="${match[1]}"`), `Missing anchor ${match[1]}`);
  }
});

test('copy controls work with collapsed instructions and expose a manual fallback', async () => {
  for (const fails of [false, true]) {
    const { get, document } = fixture();
    get('prompt').value = 'Safe reader instructions';
    get('copied').hidden = true;
    let copied;
    const panel = { open: false };
    let focused = false;
    let selected = false;
    get('prompt').closest = () => panel;
    get('prompt').focus = () => { focused = true; };
    get('prompt').select = () => { selected = true; };
    vm.runInNewContext(site, { document, Intl, Date, AbortSignal,
      navigator: { clipboard: { writeText: async value => {
        if (fails) throw new Error('Permission denied');
        copied = value;
      } } }, fetch: async () => ({ ok: false }) });
    get('copy').handlers.click();
    await new Promise(setImmediate);
    assert.equal(get('copied').hidden, false);
    if (fails) {
      assert.match(get('copied').textContent, /Sélectionnez le texte/);
      assert.equal(panel.open, true);
      assert.equal(focused, true);
      assert.equal(selected, true);
    }
    else {
      assert.equal(copied, 'Safe reader instructions');
      assert.match(get('copied').textContent, /Aucun jeton/);
    }
  }
});

test('writer URL validation matches every backend exact source host', async () => {
  for (const host of ALLOWED_HOSTS) {
    let called = false;
    const { get } = writerFixture(async () => {
      called = true;
      return { ok: true, json: async () => ({ slug: 'source-test' }) };
    });
    get('kind').value = 'url';
    get('url').value = `https://${host}/source`;
    await submit(get);
    assert.equal(called, true, host);
  }
  for (const url of ['https://opq.org.attacker.example/source', 'https://unlisted.opq.org/source',
    'https://www.opq.org:444/source', 'http://www.opq.org/source', 'https://user@www.opq.org/source']) {
    let called = false;
    const { get } = writerFixture(async () => { called = true; });
    get('kind').value = 'url';
    get('url').value = url;
    await submit(get);
    assert.equal(called, false, url);
    assert.match(get('result').className, /error/);
  }
});

test('home accessible instructions and writer return links resolve visible destinations', async () => {
  const html = await fs.readFile(new URL('../site/index.html', import.meta.url), 'utf8');
  const writerHtml = await fs.readFile(new URL('../site/writer.html', import.meta.url), 'utf8');
  assert.match(html, /<main id="main"[^>]*tabindex="-1"/);
  assert.match(html, /<summary id="prompt-label">/);
  assert.match(html, /<textarea id="prompt"[^>]*aria-labelledby="prompt-label"/);
  assert.match(html, /Dépôt de sources · accès propriétaire/);
  for (const [, id] of writerHtml.matchAll(/href="\/#([^"]+)"/g)) {
    assert.match(html, new RegExp(`<section id="${id}"`));
  }
});
