import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  onRequest,
  validateDonationInput,
  resolveStaticPaymentLink,
} from '../functions/api/donate/checkout.js';
import {
  DONATION_CONFIG,
  DON_COPY,
  formatCad,
  formatShortCad,
  validateClientAmount,
  isTrustedStripeRedirect,
} from '../site/don.js';

test('donation config, simplified copy, Apache 2.0, contact email and email_off protection render cleanly', async () => {
  assert.equal(DONATION_CONFIG.interacEmail, 'dons@pharmasoins.ca');
  assert.equal(DONATION_CONFIG.contactEmail, 'contact@pharmasoins.ca');
  assert.equal(DONATION_CONFIG.interacMaintainerLegalName, 'Danny Ho');
  assert.deepEqual(DONATION_CONFIG.presetAmountsCad, [5, 10, 25, 50]);
  assert.equal(DONATION_CONFIG.defaultAmountCad, 10);
  assert.equal(DONATION_CONFIG.minAmountCad, 1);
  assert.equal(DONATION_CONFIG.maxAmountCad, 10000);
  for (const removedKey of [
    'domainCadPerYear', 'hostingCadPerMonth', 'hostingCadPerYear',
    'aiMaintenanceCadPerYear', 'totalDirectCadPerYear', 'totalDirectCadPerMonth',
  ]) {
    assert.equal(Object.hasOwn(DONATION_CONFIG, removedKey), false, `unexpected cost key ${removedKey}`);
  }

  const html = await fs.readFile(new URL('../site/don.html', import.meta.url), 'utf8');
  assert.match(html, /<html lang="fr-CA">/);
  assert.match(html, /styles\.css\?v=20261203-don/);
  assert.match(html, /theme\.js\?v=20261130-s5a-r4/);
  assert.match(html, /don\.js\?v=/);
  assert.match(html, /id="site-lang-toggle"/);
  assert.doesNotMatch(html, /don-lang-fr|don-lang-en/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i);
  assert.doesNotMatch(html, /<style\b/i);
  assert.doesNotMatch(html, /<form\b/i);

  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'IDs must be unique on don.html');

  assert.equal((html.match(/<!--email_off-->/g) ?? []).length, (html.match(/<!--\/email_off-->/g) ?? []).length);
  const unprotected = html.replace(/<!--email_off-->[\s\S]*?<!--\/email_off-->/g, '');
  assert.doesNotMatch(unprotected, /@pharmasoins\.ca/, 'every @pharmasoins.ca address must stay inside email_off');

  for (const text of ['Apache 2.0', 'dons@pharmasoins.ca', 'Danny Ho', 'contact@pharmasoins.ca', 'À propos des dons']) {
    assert.ok(html.includes(text), `don.html missing ${text}`);
  }
  assert.doesNotMatch(html, /sponsorisé par|sponsored by|reward|badge donateur|donor tier|avantage exclusif/i);

  const removedPhrases = [
    /Transparence/i, /\b660\b/, /\b400\b/, /\b240\b/,
    /0\s*%\s*de\s*frais/i, /0%\s*fee/i,
    /Frais Stripe/i, /Stripe fees/i,
    /Avis fiscal et juridique/i, /ARC\s*\/\s*Revenu Québec/i, /CRA\s*\/\s*Revenu Québec/i,
    /Méthode 1/i, /Méthode 2/i, /Option 1/i, /Option 2/i,
  ];
  for (const pattern of removedPhrases) {
    assert.doesNotMatch(html, pattern, `don.html still contains removed copy matching ${pattern}`);
  }

  const i18nKeys = new Set([
    ...[...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]),
    ...[...html.matchAll(/data-i18n-aria-label="([^"]+)"/g)].map((m) => m[1]),
  ]);
  for (const locale of ['fr', 'en']) {
    const copy = DON_COPY[locale];
    for (const key of i18nKeys) {
      assert.equal(typeof copy[key], 'string', `DON_COPY.${locale} missing ${key}`);
      assert.ok(copy[key].trim().length > 0, `DON_COPY.${locale}.${key} is empty`);
    }
    const allCopyText = Object.values(copy).filter((v) => typeof v === 'string').join('\n');
    for (const pattern of removedPhrases) {
      assert.doesNotMatch(allCopyText, pattern, `DON_COPY.${locale} contains removed copy matching ${pattern}`);
    }
    assert.match(copy.heroLead, /Apache.*2\.0/);
    assert.ok(copy.interacNote.includes('Danny Ho'));
  }

  assert.equal(validateClientAmount('10'), 10);
  assert.equal(validateClientAmount('1.00'), 1);
  assert.equal(validateClientAmount('0.99'), null);
  assert.equal(validateClientAmount('-5'), null);
  assert.equal(formatShortCad(10, 'en'), '$10');
  assert.equal(formatShortCad(10, 'fr'), '10 $');
  assert.equal(formatCad(10, 'en'), '$10 CAD');
  assert.equal(formatCad(10, 'fr'), '10 $ CAD');
  assert.equal(DON_COPY.fr.submitLabel(10, 'one_time'), 'Donner 10 $');
  assert.equal(DON_COPY.fr.submitLabel(10, 'monthly'), 'Donner 10 $ / mois');
  assert.equal(DON_COPY.en.submitLabel(10, 'one_time'), 'Donate $10');
  assert.equal(DON_COPY.en.submitLabel(10, 'monthly'), 'Donate $10 / month');
  assert.equal(isTrustedStripeRedirect('https://checkout.stripe.com/c/pay/cs_test_123'), true);
  assert.equal(isTrustedStripeRedirect('https://evil.example/'), false);
});

test('validateDonationInput rejects invalid frequency, malformed and out-of-range amounts', () => {
  assert.equal(validateDonationInput(null).ok, false);
  assert.equal(validateDonationInput({ amount: 10, frequency: 'weekly' }).code, 'invalid-frequency');
  for (const badAmount of [0, 0.99, -10, 'abc', Infinity, 10001, 5.123]) {
    assert.equal(validateDonationInput({ amount: badAmount, frequency: 'one_time' }).ok, false, String(badAmount));
  }
  const ok = validateDonationInput({ amount: '12.50', frequency: 'monthly', locale: 'en' });
  assert.deepEqual(ok, { ok: true, amount: 12.5, unitAmount: 1250, frequency: 'monthly', locale: 'en' });
});

test('GET /api/donate/checkout reports mode without leaking secrets', async () => {
  const req = new Request('https://pharmasoins.ca/api/donate/checkout', { method: 'GET' });
  const resUnconfigured = await onRequest({ request: req, env: {} });
  assert.equal(resUnconfigured.status, 200);
  assert.deepEqual(await resUnconfigured.json(), { ok: true, stripeMode: 'unconfigured', supportedMonthlyAmounts: [] });

  const resSecret = await onRequest({ request: req, env: { STRIPE_SECRET_KEY: 'sk_test_mock_secret_123456' } });
  const secretJson = await resSecret.json();
  assert.equal(secretJson.stripeMode, 'checkout');
  assert.doesNotMatch(JSON.stringify(secretJson), /sk_test/);

  const resLinks = await onRequest({
    request: req,
    env: { STRIPE_DONATE_ONE_TIME_LINK: 'https://buy.stripe.com/test123', STRIPE_DONATE_MONTHLY_10: 'https://buy.stripe.com/m10' },
  });
  assert.deepEqual(await resLinks.json(), { ok: true, stripeMode: 'links', supportedMonthlyAmounts: [10] });
});

test('POST /api/donate/checkout enforces origin, creates one-time and monthly Stripe Checkout sessions, and handles static fallbacks', async () => {
  const badOrigin = await onRequest({
    request: new Request('https://pharmasoins.ca/api/donate/checkout', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 10, frequency: 'one_time' }),
    }),
    env: { PUBLIC_ORIGIN: 'https://pharmasoins.ca', STRIPE_SECRET_KEY: 'sk_test_mock_123456' },
  });
  assert.equal(badOrigin.status, 403);

  let captured = null;
  const mockFetch = async (url, init) => {
    captured = { url, init };
    return new Response(JSON.stringify({ id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const oneTimeRes = await onRequest({
    request: new Request('https://pharmasoins.ca/api/donate/checkout', {
      method: 'POST',
      headers: { origin: 'https://pharmasoins.ca', 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 10, frequency: 'one_time', locale: 'fr' }),
    }),
    env: { PUBLIC_ORIGIN: 'https://pharmasoins.ca', STRIPE_SECRET_KEY: 'sk_test_mock_123456' },
  }, mockFetch);
  assert.equal(oneTimeRes.status, 200);
  assert.deepEqual(await oneTimeRes.json(), {
    ok: true,
    url: 'https://checkout.stripe.com/c/pay/cs_test_1',
    mode: 'payment',
  });
  assert.equal(captured.url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(captured.init.headers['stripe-version'], '2024-11-20.acacia');
  const oneTimeParams = new URLSearchParams(captured.init.body);
  assert.equal(oneTimeParams.get('mode'), 'payment');
  assert.equal(oneTimeParams.get('submit_type'), 'donate');
  assert.equal(oneTimeParams.get('locale'), 'fr-CA');
  assert.equal(oneTimeParams.get('line_items[0][price_data][currency]'), 'cad');
  assert.equal(oneTimeParams.get('line_items[0][price_data][unit_amount]'), '1000');
  assert.equal(oneTimeParams.get('line_items[0][price_data][product_data][name]'), 'Contribution volontaire — pharmasoins.ca');
  assert.equal(oneTimeParams.get('success_url'), 'https://pharmasoins.ca/don?status=success&lang=fr');
  assert.equal(oneTimeParams.get('cancel_url'), 'https://pharmasoins.ca/don?status=canceled&lang=fr');

  const monthlyRes = await onRequest({
    request: new Request('http://127.0.0.1:8795/api/donate/checkout', {
      method: 'POST',
      headers: { origin: 'http://127.0.0.1:8795', 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 5, frequency: 'monthly', locale: 'en' }),
    }),
    env: { PUBLIC_ORIGIN: 'http://127.0.0.1:8795', STRIPE_SECRET_KEY: 'sk_test_mock_123456' },
  }, mockFetch);
  assert.equal(monthlyRes.status, 200);
  const monthlyParams = new URLSearchParams(captured.init.body);
  assert.equal(monthlyParams.get('mode'), 'subscription');
  assert.equal(monthlyParams.get('submit_type'), 'donate');
  assert.equal(monthlyParams.get('locale'), 'en');
  assert.equal(monthlyParams.get('line_items[0][price_data][unit_amount]'), '500');
  assert.equal(monthlyParams.get('line_items[0][price_data][recurring][interval]'), 'month');
  assert.equal(monthlyParams.get('line_items[0][price_data][product_data][name]'), 'Contribution mensuelle — pharmasoins.ca');
  assert.equal(monthlyParams.get('success_url'), 'http://127.0.0.1:8795/don?status=success&lang=en');
  assert.equal(monthlyParams.get('cancel_url'), 'http://127.0.0.1:8795/don?status=canceled&lang=en');

  assert.deepEqual(
    resolveStaticPaymentLink({ STRIPE_DONATE_ONE_TIME_LINK: 'https://donate.stripe.com/abc' }, { amount: 15, frequency: 'one_time' }),
    { ok: true, url: 'https://donate.stripe.com/abc', mode: 'payment_link' },
  );
  assert.deepEqual(
    resolveStaticPaymentLink({ STRIPE_DONATE_MONTHLY_5: 'https://buy.stripe.com/m5' }, { amount: 10, frequency: 'monthly' }),
    { ok: false, status: 400, code: 'monthly-tier-unavailable', availableAmounts: [5] },
  );
  const unconfiguredRes = await onRequest({
    request: new Request('https://pharmasoins.ca/api/donate/checkout', {
      method: 'POST',
      headers: { origin: 'https://pharmasoins.ca', 'content-type': 'application/json' },
      body: JSON.stringify({ amount: 10, frequency: 'one_time' }),
    }),
    env: { PUBLIC_ORIGIN: 'https://pharmasoins.ca' },
  });
  assert.equal(unconfiguredRes.status, 503);
  assert.equal((await unconfiguredRes.json()).code, 'stripe-not-configured');
});
