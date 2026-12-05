import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const readSite = (name) => fs.readFileSync(path.join(root, 'site', name), 'utf8');

test('theme.js implements Quebec Law 25 cookie banner, bilingual copy, and opt-in defaults without demo storage', () => {
  const themeJs = readSite('theme.js');
  for (const requiredCopy of [
    'Nous utilisons des témoins de connexion',
    'Nous utilisons des témoins nécessaires au fonctionnement et à la sécurité de notre site Web. Avec votre consentement, nous utilisons également des témoins non nécessaires pour analyser l’utilisation de notre site et améliorer votre expérience.',
    'Vous pouvez accepter tous les témoins, refuser les témoins non nécessaires ou gérer vos préférences. Vous pouvez modifier vos choix en tout temps.',
    'Politique de confidentialité',
    'Accepter tous les témoins',
    'Refuser les témoins non nécessaires',
    'Gérer mes préférences',
    'Gérer les témoins',
    'pharmasoins:cookie-consent',
    '/patient-demo',
    'Cookie preferences',
    'Accept all cookies',
    'Decline non-essential cookies',
    'Manage my preferences',
  ]) {
    assert.ok(themeJs.includes(requiredCopy), `missing cookie copy in theme.js: ${requiredCopy}`);
  }
  assert.doesNotMatch(themeJs, /conseil/i);
  assert.match(themeJs, /essentialInput\.disabled\s*=\s*true/);
  assert.match(themeJs, /essentialInput\.checked\s*=\s*true/);
  assert.match(themeJs, /analytics:\s*Boolean\(/);
});

test('faq.html covers all core categories, strict CSP constraints, email protection, and bilingual keys', () => {
  const faqHtml = readSite('faq.html');
  const siteLangJs = readSite('site-lang.js');

  assert.match(faqHtml, /<html lang="fr-CA">/);
  assert.match(faqHtml, /<link rel="stylesheet" href="\/styles\.css\?v=20261130-s5a-r4">/);
  assert.match(faqHtml, /<script src="\/theme\.js\?v=20261130-s5a-r4"><\/script>/);
  assert.match(faqHtml, /<script type="module" src="\/site-lang\.js\?v=20261204-faq1"><\/script>/);
  assert.doesNotMatch(faqHtml, /<form\b|<input\b|<style\b|<script(?![^>]*src=)/i);
  assert.doesNotMatch(faqHtml, /conseil/i);

  for (const id of ['faq-general', 'faq-patients', 'faq-pharmaciens', 'faq-vaccination', 'faq-confidentialite']) {
    assert.ok(faqHtml.includes(`id="${id}"`), `missing section ${id}`);
  }
  const items = faqHtml.match(/<details class="faq-item"/g) || [];
  assert.ok(items.length >= 15, `expected at least 15 FAQ items, got ${items.length}`);

  assert.match(faqHtml, /<!--email_off-->.*?contact@pharmasoins\.ca.*?<!--\/email_off-->/);
  const outsideEmailOff = faqHtml.replace(/<!--email_off-->[\s\S]*?<!--\/email_off-->/g, '');
  assert.doesNotMatch(outsideEmailOff, /contact@pharmasoins\.ca/, 'every contact@pharmasoins.ca occurrence must be inside email_off');

  assert.ok(faqHtml.includes('data-cookie-preferences="inline"'));
  assert.ok(faqHtml.includes('data-cookie-preferences="footer"'));

  const faqKeys = [...faqHtml.matchAll(/data-faq="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(faqKeys.length >= 30);
  for (const key of faqKeys) {
    assert.ok(siteLangJs.includes(`${key}:`), `missing EN translation key ${key} in site-lang.js`);
  }
});

test('public pages expose FAQ links and footer/privacy cookie triggers while preserving documents.html invariants', () => {
  for (const page of ['index.html', 'patient.html', 'professionnel.html', 'agent.html', 'documents.html', 'don.html']) {
    const html = readSite(page);
    assert.ok(html.includes('href="/faq.html"'), `${page} should link /faq.html`);
  }

  for (const page of ['index.html', 'documents.html', 'faq.html']) {
    assert.ok(readSite(page).includes('data-cookie-preferences="footer"'), `${page} footer should include cookie trigger`);
  }

  const docsHtml = readSite('documents.html');
  assert.doesNotMatch(docsHtml, /analytics|<form\b|<input\b/i);
  assert.ok(docsHtml.includes('data-cookie-preferences="inline"'));

  const donJs = readSite('don.js');
  const navFaqMatches = donJs.match(/navFaq:\s*'FAQ'/g) || [];
  assert.equal(navFaqMatches.length, 2, 'don.js must define navFaq in both fr and en copies');
});
