// First-party branded short-link redirect (/p/<pharmacyId>[?l=en][&c=nouveau-dossier])
// onto /formulaire?pharmacy=<id>... Keeps SMS messages <= 160 GSM-7 chars without third-party
// URL shorteners (bit.ly / tinyurl) that Canadian carriers block. Same-origin only, zero PHI.
const VALID_ID = /^[a-zA-Z0-9_-]{3,80}$/;
const VALID_LOCALES = new Set(['fr', 'en', 'vi', 'es', 'el', 'it', 'zh-Hans', 'zh-Hant']);
const VALID_CATEGORIES = new Set(['consultation', 'voyage', 'cou', 'nouveau-dossier']);

const HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000',
  'x-robots-tag': 'noindex',
};

export const onRequest = async ({ request, params }) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return Response.json({ ok: false, code: 'method-not-allowed' }, {
      status: 405,
      headers: { ...HEADERS, allow: 'GET, HEAD' },
    });
  }
  const id = typeof params?.id === 'string' ? params.id.trim() : '';
  if (!VALID_ID.test(id) || id === '.' || id === '..') {
    return Response.json({ ok: false, code: 'not-found' }, { status: 404, headers: HEADERS });
  }
  const url = new URL(request.url);
  const target = new URLSearchParams();
  target.set('pharmacy', id);

  const lang = (url.searchParams.get('l') || url.searchParams.get('lang') || '').trim();
  if (VALID_LOCALES.has(lang)) target.set('lang', lang);

  const cat = (url.searchParams.get('c') || '').trim();
  if (VALID_CATEGORIES.has(cat)) target.set('category', cat);

  return new Response(null, {
    status: 302,
    headers: {
      ...HEADERS,
      location: `/formulaire?${target.toString()}`,
    },
  });
};
