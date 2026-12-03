// Opt-in pharmacy address search through Google Places API (New). The API key stays server-side; the
// browser only sees enabled/stub flags. A local deterministic stub supports founder iteration without
// a Google key or any real Google call.
import { isObject, json } from './util.mjs';

const PLACE_ID = /^[A-Za-z0-9_-]{5,300}$/;
const SEARCH_LIMIT = 6;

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

export async function placesSearch(env, body, fetchImpl = fetch, { mode = 'pharmacy' } = {}) {
  if (!placesEnabled(env)) return json(404, { ok: false, code: 'places-unavailable' });
  if (!isObject(body) || typeof body.query !== 'string') return json(400, { ok: false, code: 'request-invalid' });
  const query = body.query.trim().slice(0, 120);
  if (query.length < 3) return json(200, { ok: true, suggestions: [] });
  if (env.PLACES_STUB === '1') return json(200, { ok: true, suggestions: stubSuggestions(query, mode) });
  try {
    const payload = {
      input: query,
      includedRegionCodes: ['ca'],
      languageCode: typeof body.lang === 'string' && /^[a-z]{2}/i.test(body.lang) ? body.lang.slice(0, 2).toLowerCase() : 'fr',
      ...(mode === 'pharmacy' ? { includedPrimaryTypes: ['pharmacy'] } : {}),
    };
    const response = await fetchImpl('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': env.GOOGLE_PLACES_API_KEY.trim() },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return placesFailure(response);
    }
    const result = await response.json();
    const suggestions = (result.suggestions ?? []).map((entry) => {
      const prediction = entry?.placePrediction;
      if (!prediction?.placeId) return null;
      return { placeId: prediction.placeId, text: prediction.text?.text ?? prediction.structuredFormat?.mainText?.text ?? '' };
    }).filter(Boolean).slice(0, SEARCH_LIMIT);
    return json(200, { ok: true, suggestions });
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

export async function placesDetail(env, body, fetchImpl = fetch) {
  if (!placesEnabled(env)) return json(404, { ok: false, code: 'places-unavailable' });
  if (!isObject(body) || typeof body.placeId !== 'string' || !PLACE_ID.test(body.placeId)) {
    return json(400, { ok: false, code: 'request-invalid' });
  }
  if (env.PLACES_STUB === '1') return json(200, { ok: true, address: stubAddress(body.placeId) });
  try {
    const response = await fetchImpl(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(body.placeId)}?languageCode=fr&regionCode=CA`,
      {
        headers: {
          'X-Goog-Api-Key': env.GOOGLE_PLACES_API_KEY.trim(),
          'X-Goog-FieldMask': 'addressComponents,formattedAddress',
        },
      },
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      return placesFailure(response);
    }
    const result = await response.json();
    const components = Array.isArray(result.addressComponents) ? result.addressComponents : [];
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
      street = String(result.formattedAddress ?? '').split(',')[0].trim();
    }
    if (!street || !city || province !== 'QC') return json(422, { ok: false, code: 'address-unsupported' });
    const postalCode = postal.toUpperCase().replace(/\s+/g, '').replace(/^(.{3})(.+)$/, '$1 $2');
    return json(200, { ok: true, address: { street, city, province, postalCode } });
  } catch {
    return unavailable();
  }
}
