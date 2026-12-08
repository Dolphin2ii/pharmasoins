// Opt-in pharmacy address search & deterministic Québec pharmacy verification through Google Places
// API (New). The API key stays server-side; the browser only sees enabled/stub flags. A local
// deterministic stub supports founder iteration without a Google key or any real Google call.
import { normalizePhone } from '../../clinical/shared/phone.mjs';
import { isObject, json } from './util.mjs';

const PLACE_ID = /^[A-Za-z0-9_-]{5,300}$/;
const SEARCH_LIMIT = 6;
const HAS_ADDRESS_CUE = /\d|\b(?:rue|boul|boulevard|ave|avenue|ch|chemin|route|rang|pl|place|st|saint|sainte|qc|montreal|quebec|laval|longueuil|gatineau|sherbrooke)\b|[a-z]\d[a-z]/i;
const DETAIL_FIELD_MASK = [
  'id', 'displayName', 'addressComponents', 'formattedAddress',
  'nationalPhoneNumber', 'internationalPhoneNumber',
  'primaryType', 'types', 'businessStatus', 'googleMapsUri',
].join(',');
const SEARCH_TEXT_FIELD_MASK = 'places.id,places.displayName,places.formattedAddress';
const VERIFY_TEXT_FIELD_MASK = [
  'places.id', 'places.displayName', 'places.addressComponents', 'places.formattedAddress',
  'places.nationalPhoneNumber', 'places.internationalPhoneNumber',
  'places.primaryType', 'places.types', 'places.businessStatus', 'places.googleMapsUri',
].join(',');
const PHARMACY_TYPES = new Set(['pharmacy', 'drugstore']);

export function placesEnabled(env) {
  return env.PLACES_STUB === '1'
    || (typeof env.GOOGLE_PLACES_API_KEY === 'string' && env.GOOGLE_PLACES_API_KEY.trim().length >= 20);
}

function unavailable() {
  return json(503, { ok: false, code: 'places-unavailable' });
}

// A rejected key or a billing/quota refusal is a configuration problem, not a transient upstream
// failure: the operator sees a distinct code and no secret or Google response text is echoed.
function placesFailure(response) {
  return response.status === 401 || response.status === 403
    ? json(503, { ok: false, code: 'places-auth-failed' })
    : unavailable();
}

function stubSuggestions(query, mode = 'pharmacy') {
  const value = query.trim();
  if (!value) return [];
  if (mode === 'address') {
    return [
      { placeId: 'stub-addr-1', text: `${value} — 1234 Rue Sainte-Catherine Ouest, Montréal, QC H3G 1P1` },
      { placeId: 'stub-addr-2', text: `${value} — 450 Avenue du Parc, Montréal, QC H2V 4E4` },
    ];
  }
  return [
    { placeId: 'stub-pharmacie-nord', text: `${value} — 100 Rue Fictive, Montréal, QC H2X 1A1` },
    { placeId: 'stub-pharmacie-sud', text: `${value} — 200 Rue Fictive, Montréal, QC H2X 1A2` },
  ];
}

async function autocompleteQuery(env, fetchImpl, payload) {
  const response = await fetchImpl('https://places.googleapis.com/v1/places:autocomplete', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': env.GOOGLE_PLACES_API_KEY.trim() },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { error: placesFailure(response), suggestions: [] };
  }
  const result = await response.json();
  const suggestions = (result.suggestions ?? []).map((entry) => {
    const prediction = entry?.placePrediction;
    if (!prediction?.placeId) return null;
    return { placeId: prediction.placeId, text: prediction.text?.text ?? prediction.structuredFormat?.mainText?.text ?? '' };
  }).filter(Boolean).slice(0, SEARCH_LIMIT);
  return { error: null, suggestions };
}

async function textSearchPlaces(env, fetchImpl, { textQuery, languageCode = 'fr', fieldMask, pageSize = SEARCH_LIMIT }) {
  const response = await fetchImpl('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-Goog-Api-Key': env.GOOGLE_PLACES_API_KEY.trim(),
      'X-Goog-FieldMask': fieldMask,
    },
    body: JSON.stringify({
      textQuery,
      includedType: 'pharmacy',
      strictTypeFiltering: true,
      regionCode: 'CA',
      languageCode,
      pageSize,
    }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { error: placesFailure(response), places: [] };
  }
  const result = await response.json();
  return { error: null, places: Array.isArray(result?.places) ? result.places : [] };
}

export async function placesSearch(env, body, fetchImpl = fetch, { mode = 'pharmacy' } = {}) {
  if (!placesEnabled(env)) return json(404, { ok: false, code: 'places-unavailable' });
  if (!isObject(body) || typeof body.query !== 'string') return json(400, { ok: false, code: 'request-invalid' });
  const query = body.query.trim().slice(0, 120);
  if (query.length < 3) return json(200, { ok: true, suggestions: [] });
  if (env.PLACES_STUB === '1') return json(200, { ok: true, suggestions: stubSuggestions(query, mode) });
  const languageCode = typeof body.lang === 'string' && /^[a-z]{2}/i.test(body.lang)
    ? body.lang.slice(0, 2).toLowerCase() : 'fr';
  try {
    if (mode !== 'pharmacy') {
      const addrRes = await autocompleteQuery(env, fetchImpl, {
        input: query, includedRegionCodes: ['ca'], languageCode,
      });
      return addrRes.error ?? json(200, { ok: true, suggestions: addrRes.suggestions });
    }
    // 1. Autocomplete pharmacy names directly.
    const ac = await autocompleteQuery(env, fetchImpl, {
      input: query, includedRegionCodes: ['ca'], languageCode, includedPrimaryTypes: ['pharmacy'],
    });
    if (ac.error) return ac.error;
    if (ac.suggestions.length) return json(200, { ok: true, suggestions: ac.suggestions });

    const foldedQuery = query.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (!HAS_ADDRESS_CUE.test(foldedQuery)) {
      return json(200, { ok: true, suggestions: [] });
    }

    // 2. Typing a street address ("1200 Rue ...") often returns 0 primary-type autocomplete hits;
    // searchText resolves Québec pharmacies located at or near that address/postal code.
    const txt = await textSearchPlaces(env, fetchImpl, {
      textQuery: query, languageCode, fieldMask: SEARCH_TEXT_FIELD_MASK, pageSize: SEARCH_LIMIT,
    });
    if (!txt.error && txt.places.length) {
      const suggestions = txt.places.map((p) => {
        if (!p?.id) return null;
        return {
          placeId: p.id,
          text: [p.displayName?.text, p.formattedAddress].filter(Boolean).join(' — '),
        };
      }).filter(Boolean).slice(0, SEARCH_LIMIT);
      if (suggestions.length) return json(200, { ok: true, suggestions });
    }

    // 3. Final fallback: general Canadian address autocomplete so staff can still fill street/city/postal.
    const fallback = await autocompleteQuery(env, fetchImpl, {
      input: query, includedRegionCodes: ['ca'], languageCode,
    });
    if (fallback.error) return txt.error ?? fallback.error;
    return json(200, { ok: true, suggestions: fallback.suggestions });
  } catch {
    return unavailable();
  }
}

function component(components, type) {
  return components.find((entry) => Array.isArray(entry.types) && entry.types.includes(type));
}

function stubAddress(placeId) {
  if (placeId === 'stub-addr-1') {
    return { street: '1234 Rue Sainte-Catherine Ouest', city: 'Montréal', province: 'QC', postalCode: 'H3G 1P1' };
  }
  if (placeId === 'stub-addr-2') {
    return { street: '450 Avenue du Parc', city: 'Montréal', province: 'QC', postalCode: 'H2V 4E4' };
  }
  return placeId === 'stub-pharmacie-sud'
    ? { street: '200 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A2' }
    : { street: '100 Rue Fictive', city: 'Montréal', province: 'QC', postalCode: 'H2X 1A1' };
}

function stubPlace(placeId) {
  const isPharm = placeId === 'stub-pharmacie-nord' || placeId === 'stub-pharmacie-sud';
  const name = placeId === 'stub-pharmacie-sud'
    ? 'Pharmacie Sud Fictive'
    : placeId === 'stub-pharmacie-nord'
      ? 'Pharmacie Nord Fictive'
      : '';
  return {
    placeId,
    name,
    phone: isPharm ? (placeId === 'stub-pharmacie-sud' ? '5145550200' : '5145550100') : '',
    formattedPhone: isPharm ? (placeId === 'stub-pharmacie-sud' ? '(514) 555-0200' : '(514) 555-0100') : '',
    isPharmacy: isPharm,
    operational: true,
    businessStatus: 'OPERATIONAL',
    googleMapsUri: '',
  };
}

function parseAddress(result) {
  const components = Array.isArray(result?.addressComponents) ? result.addressComponents : [];
  const route = component(components, 'route')?.longText ?? '';
  const number = component(components, 'street_number')?.longText ?? '';
  // Montréal addresses are often returned inside a borough: `locality` and `postal_town` can both be
  // absent while `sublocality_level_1` / `sublocality` carries the city.
  const city = component(components, 'locality')?.longText
    ?? component(components, 'postal_town')?.longText
    ?? component(components, 'sublocality_level_1')?.longText
    ?? component(components, 'sublocality')?.longText
    ?? component(components, 'administrative_area_level_2')?.longText ?? '';
  const province = component(components, 'administrative_area_level_1')?.shortText ?? '';
  const postal = component(components, 'postal_code')?.longText ?? '';
  let street = [number, route].filter(Boolean).join(' ').trim();
  // Google sometimes omits the street components but still returns a full formatted address; the
  // first comma-delimited segment is the street for a Québec address.
  if (!street && province === 'QC') {
    street = String(result?.formattedAddress ?? '').split(',')[0].trim();
  }
  if (!street || !city || province !== 'QC') return null;
  const postalCode = postal.toUpperCase().replace(/\s+/g, '').replace(/^(.{3})(.+)$/, '$1 $2');
  return { street, city, province, postalCode };
}

function parsePlaceMeta(result) {
  const phone = normalizePhone(result?.nationalPhoneNumber || result?.internationalPhoneNumber || '') || '';
  const types = Array.isArray(result?.types) ? result.types : [];
  const isPharmacy = PHARMACY_TYPES.has(result?.primaryType) || types.some((t) => PHARMACY_TYPES.has(t));
  const status = typeof result?.businessStatus === 'string' && result.businessStatus ? result.businessStatus : 'OPERATIONAL';
  return {
    placeId: typeof result?.id === 'string' ? result.id : null,
    name: typeof result?.displayName?.text === 'string' ? result.displayName.text : '',
    phone,
    formattedPhone: typeof result?.nationalPhoneNumber === 'string' ? result.nationalPhoneNumber : '',
    isPharmacy,
    operational: status === 'OPERATIONAL',
    businessStatus: status,
    googleMapsUri: typeof result?.googleMapsUri === 'string' ? result.googleMapsUri : '',
  };
}

async function fetchPlaceById(env, fetchImpl, placeId, fieldMask) {
  const response = await fetchImpl(
    `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=fr&regionCode=CA`,
    {
      headers: {
        'X-Goog-Api-Key': env.GOOGLE_PLACES_API_KEY.trim(),
        'X-Goog-FieldMask': fieldMask,
      },
    },
  );
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return { error: placesFailure(response), result: null };
  }
  return { error: null, result: await response.json() };
}

export async function placesDetail(env, body, fetchImpl = fetch) {
  if (!placesEnabled(env)) return json(404, { ok: false, code: 'places-unavailable' });
  if (!isObject(body) || typeof body.placeId !== 'string' || !PLACE_ID.test(body.placeId)) {
    return json(400, { ok: false, code: 'request-invalid' });
  }
  if (env.PLACES_STUB === '1') {
    return json(200, { ok: true, address: stubAddress(body.placeId), place: stubPlace(body.placeId) });
  }
  try {
    const fetched = await fetchPlaceById(env, fetchImpl, body.placeId, DETAIL_FIELD_MASK);
    if (fetched.error) return fetched.error;
    const address = parseAddress(fetched.result);
    if (!address) return json(422, { ok: false, code: 'address-unsupported' });
    return json(200, { ok: true, address, place: parsePlaceMeta(fetched.result) });
  } catch {
    return unavailable();
  }
}

const normWord = (value) => String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const normPostal = (value) => String(value ?? '').toUpperCase().replace(/\s+/g, '');
const streetNumber = (value) => (/^\d+/.exec(String(value ?? '').trim())?.[0] ?? '');

function candidateMatches(candidate, branch, targetPhone) {
  if (!candidate || typeof candidate !== 'object') return null;
  const address = parseAddress(candidate);
  const meta = parsePlaceMeta(candidate);
  if (!address || address.province !== 'QC') return null;
  if (!meta.isPharmacy || !meta.operational) return null;
  if (!meta.phone || meta.phone !== targetPhone) return null;

  const claimPostal = normPostal(branch.postalCode);
  const placePostal = normPostal(address.postalCode);
  const postalMatch = Boolean(claimPostal && placePostal && claimPostal === placePostal);

  const claimNum = streetNumber(branch.street);
  const placeNum = streetNumber(address.street);
  const cityMatch = normWord(branch.city) === normWord(address.city);
  const streetCityMatch = Boolean(claimNum && placeNum && claimNum === placeNum && cityMatch);

  if (!postalMatch && !streetCityMatch) return null;
  return { address, meta };
}

/**
 * Deterministically verify a Québec pharmacy by cross-checking Google Places API (New):
 * operational pharmacy type + QC address/postal match + exact listed phone number match.
 * Returns null only when live Places lookup is disabled/stubbed.
 */
export async function verifyPharmacyWithPlaces(env, branch, fetchImpl = fetch) {
  if (!env || env.PLACES_STUB === '1' || typeof env.GOOGLE_PLACES_API_KEY !== 'string' || env.GOOGLE_PLACES_API_KEY.trim().length < 20) {
    return null;
  }
  const targetPhone = normalizePhone(branch?.phone);
  const claimAddress = [branch?.street, branch?.city, branch?.province || 'QC', branch?.postalCode].filter(Boolean).join(', ');
  if (!targetPhone || !branch?.street || !branch?.city) {
    return { outcome: 'manual-review', reason: 'invalid-phone', phone: targetPhone, claimedAddress: claimAddress };
  }
  try {
    const candidates = [];
    if (typeof branch.placeId === 'string' && PLACE_ID.test(branch.placeId)) {
      const byId = await fetchPlaceById(env, fetchImpl, branch.placeId, DETAIL_FIELD_MASK);
      if (byId.result) candidates.push(byId.result);
    }
    const query = [branch.name, branch.street, branch.city, 'QC', branch.postalCode].filter(Boolean).join(' ');
    const byText = await textSearchPlaces(env, fetchImpl, {
      textQuery: query, languageCode: 'fr', fieldMask: VERIFY_TEXT_FIELD_MASK, pageSize: 5,
    });
    candidates.push(...byText.places);

    for (const candidate of candidates) {
      const hit = candidateMatches(candidate, branch, targetPhone);
      if (!hit) continue;
      const slug = String(hit.meta.placeId || targetPhone).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 48);
      return {
        outcome: 'match',
        branchId: `gp-${slug}`,
        address: `${hit.address.street}, ${hit.address.city}, QC ${hit.address.postalCode}`,
        phone: targetPhone,
        line: 'location',
        sourceLocator: hit.meta.googleMapsUri || `google-places:${hit.meta.placeId || slug}`,
        retrievedAt: new Date().toISOString().slice(0, 10),
        permission: 'google-places-api',
        reason: 'google-places-pharmacy-phone-match',
        rule: 'google-places-pharmacy-v1',
        matchedName: hit.meta.name,
      };
    }
    return {
      outcome: 'manual-review',
      reason: 'google-places-no-phone-match',
      phone: targetPhone,
      claimedAddress: claimAddress,
    };
  } catch {
    return {
      outcome: 'manual-review',
      reason: 'google-places-error',
      phone: targetPhone,
      claimedAddress: claimAddress,
    };
  }
}
