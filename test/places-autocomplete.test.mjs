import assert from 'node:assert/strict';
import test from 'node:test';
import {
  attachPlacesAutocomplete,
  fetchPlaceDetail,
  formatPlacePhone,
  formatQuebecAddress,
  getPlacesStatus,
  isPharmacyPlace,
  resetPlacesStatusCache,
  searchPlaces,
} from '../site/places-autocomplete.js';

function createMockElement(tagName, id = '') {
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    value: '',
    textContent: '',
    hidden: false,
    type: '',
    className: '',
    tabIndex: 0,
    children: [],
    listeners,
    setAttribute(name, val) { attrs.set(name, String(val)); },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    removeAttribute(name) { attrs.delete(name); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, extra = {}) {
      const event = { key: '', target: el, preventDefault() {}, ...extra };
      for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
      return event;
    },
    append(...nodes) {
      for (const node of nodes) {
        node.parentNode = el;
        el.children.push(node);
      }
    },
    replaceChildren(...nodes) {
      el.children.length = 0;
      el.append(...nodes);
    },
    querySelectorAll(selector) {
      if (selector === '[role="option"]') {
        return el.children.filter((c) => c.getAttribute('role') === 'option');
      }
      return [];
    },
    contains(target) {
      return target === el || el.children.includes(target);
    },
    focus() { el.focused = true; },
    click() { el.dispatch('click'); },
  };
  if (id) el.setAttribute('id', id);
  return el;
}

test('formatQuebecAddress formats valid QC addresses and handles sparse inputs', () => {
  assert.equal(
    formatQuebecAddress({ street: '1234 Rue Sainte', city: 'Montréal', province: 'qc', postalCode: 'h3g 1p1' }),
    '1234 Rue Sainte, Montréal, QC H3G 1P1',
  );
  assert.equal(
    formatQuebecAddress({ street: '100 Rue Principale', city: 'Québec' }),
    '100 Rue Principale, Québec, QC',
  );
  assert.equal(formatQuebecAddress({ street: '200 Rue A' }), '200 Rue A');
  assert.equal(formatQuebecAddress(null), '');
  assert.equal(formatQuebecAddress('invalid'), '');
});

test('getPlacesStatus caches results, resets via resetPlacesStatusCache, and degrades on errors', async () => {
  const prevFetch = globalThis.fetch;
  try {
    resetPlacesStatusCache();
    let calls = 0;
    globalThis.fetch = async (url, init) => {
      calls += 1;
      assert.equal(url, '/api/places/search');
      assert.equal(init.method, 'GET');
      return new Response(JSON.stringify({ ok: true, enabled: true, stub: false }), { status: 200 });
    };
    const first = await getPlacesStatus();
    const second = await getPlacesStatus();
    assert.deepEqual(first, { ok: true, enabled: true, stub: false });
    assert.deepEqual(second, { ok: true, enabled: true, stub: false });
    assert.equal(calls, 1, 'status promise should be cached');

    resetPlacesStatusCache();
    globalThis.fetch = async () => new Response('fail', { status: 503 });
    assert.deepEqual(await getPlacesStatus(), { ok: false, enabled: false, stub: false });

    resetPlacesStatusCache();
    globalThis.fetch = async () => { throw new Error('offline'); };
    assert.deepEqual(await getPlacesStatus(), { ok: false, enabled: false, stub: false });
  } finally {
    resetPlacesStatusCache();
    globalThis.fetch = prevFetch;
  }
});

test('searchPlaces and fetchPlaceDetail enforce query length, handoffFetch precedence, and Pages fallback', async () => {
  const prevFetch = globalThis.fetch;
  try {
    resetPlacesStatusCache();
    assert.deepEqual(await searchPlaces({ query: 'ab' }), { ok: true, suggestions: [] });
    assert.equal(await fetchPlaceDetail({ placeId: '' }), null);

    // handoffFetch thunk takes precedence over Pages API fallback.
    const hfCalls = [];
    const hf = async (action, payload) => {
      hfCalls.push({ action, payload });
      if (action === 'address-search') return { ok: true, suggestions: [{ placeId: 'p1', text: 'Suggestion 1' }] };
      if (action === 'pharmacy-address-detail') return { ok: true, address: { street: '1 Rue X', city: 'Laval' } };
      return { ok: false };
    };
    const viaThunk = await searchPlaces({ query: '1234', mode: 'address', lang: 'en', handoffFetch: () => hf });
    assert.equal(viaThunk.ok, true);
    assert.deepEqual(hfCalls[0], { action: 'address-search', payload: { query: '1234', lang: 'en' } });

    const detailViaHf = await fetchPlaceDetail({ placeId: 'p1', mode: 'pharmacy', handoffFetch: hf });
    assert.equal(detailViaHf.ok, true);
    assert.deepEqual(hfCalls[1], { action: 'pharmacy-address-detail', payload: { placeId: 'p1' } });

    // When disabled, /api/places fallback returns null without POSTing.
    let postCalls = 0;
    globalThis.fetch = async (url, init) => {
      if (init.method === 'GET') return new Response(JSON.stringify({ ok: true, enabled: false, stub: false }), { status: 200 });
      postCalls += 1;
      return new Response('{}', { status: 500 });
    };
    assert.equal(await searchPlaces({ query: 'Montréal' }), null);
    assert.equal(postCalls, 0);

    // When enabled and handoffFetch fails, falls back to /api/places/search & /detail.
    resetPlacesStatusCache();
    globalThis.fetch = async (url, init) => {
      if (url === '/api/places/search' && init.method === 'GET') {
        return new Response(JSON.stringify({ ok: true, enabled: true, stub: true }), { status: 200 });
      }
      if (url === '/api/places/search' && init.method === 'POST') {
        return new Response(JSON.stringify({ ok: true, suggestions: [{ placeId: 'g1', text: 'Pharmacie Test' }] }), { status: 200 });
      }
      if (url === '/api/places/detail' && init.method === 'POST') {
        return new Response(JSON.stringify({ ok: true, address: { street: '50 Rue King', city: 'Sherbrooke' } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };
    const pagesSearch = await searchPlaces({ query: 'Sherbrooke', handoffFetch: async () => ({ ok: false }) });
    assert.equal(pagesSearch.suggestions[0].placeId, 'g1');
    const pagesDetail = await fetchPlaceDetail({ placeId: 'g1' });
    assert.equal(pagesDetail.address.city, 'Sherbrooke');
  } finally {
    resetPlacesStatusCache();
    globalThis.fetch = prevFetch;
  }
});

test('attachPlacesAutocomplete wires combobox/listbox ARIA, keyboard navigation, selection, and cleanup', async () => {
  const prevFetch = globalThis.fetch;
  const prevDoc = globalThis.document;
  try {
    resetPlacesStatusCache();
    const docListeners = new Map();
    globalThis.document = {
      documentElement: { lang: 'fr-CA' },
      createElement: (tag) => createMockElement(tag),
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        docListeners.get(type)?.delete(fn);
      },
    };
    globalThis.fetch = async (url, init) => {
      if (url === '/api/places/search' && init.method === 'GET') {
        return new Response(JSON.stringify({ ok: true, enabled: true, stub: false }), { status: 200 });
      }
      if (url === '/api/places/search' && init.method === 'POST') {
        return new Response(JSON.stringify({
          ok: true,
          suggestions: [
            { placeId: 'pl_1', text: '100 Rue Sainte-Catherine, Montréal' },
            { placeId: 'pl_2', text: '200 Rue Peel, Montréal' },
          ],
        }), { status: 200 });
      }
      if (url === '/api/places/detail' && init.method === 'POST') {
        return new Response(JSON.stringify({
          ok: true,
          address: { street: '200 Rue Peel', city: 'Montréal', province: 'QC', postalCode: 'H3A 1W5' },
          place: { name: 'Pharmacie Peel' },
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    const input = createMockElement('input', 'test-address');
    const listEl = createMockElement('div', 'test-address-list');
    listEl.hidden = true;
    const selected = [];
    const changes = [];

    const detach = attachPlacesAutocomplete({
      input,
      listEl,
      mode: 'address',
      debounceMs: 0,
      onInputChange: (val) => changes.push(val),
      onSelect: (res) => selected.push(res),
    });

    assert.equal(input.getAttribute('role'), 'combobox');
    assert.equal(input.getAttribute('aria-controls'), 'test-address-list');
    assert.equal(input.getAttribute('aria-autocomplete'), 'list');
    assert.equal(input.getAttribute('aria-expanded'), 'false');
    assert.equal(listEl.getAttribute('role'), 'listbox');

    input.value = 'Montréal';
    input.dispatch('input');
    assert.deepEqual(changes, ['Montréal']);
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(listEl.hidden, false);
    assert.equal(input.getAttribute('aria-expanded'), 'true');
    assert.equal(listEl.children.length, 2);
    assert.equal(listEl.children[0].id, 'test-address-list-opt-0');
    assert.equal(listEl.children[1].id, 'test-address-list-opt-1');

    // ArrowDown highlights first option; second ArrowDown highlights second option.
    input.dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(input.getAttribute('aria-activedescendant'), 'test-address-list-opt-0');
    assert.equal(listEl.children[0].getAttribute('aria-selected'), 'true');
    input.dispatch('keydown', { key: 'ArrowDown' });
    assert.equal(input.getAttribute('aria-activedescendant'), 'test-address-list-opt-1');
    assert.equal(listEl.children[0].getAttribute('aria-selected'), 'false');
    assert.equal(listEl.children[1].getAttribute('aria-selected'), 'true');

    // Escape closes dropdown and clears active descendant.
    input.dispatch('keydown', { key: 'Escape' });
    assert.equal(listEl.hidden, true);
    assert.equal(input.getAttribute('aria-expanded'), 'false');
    assert.equal(input.getAttribute('aria-activedescendant'), null);

    // Trigger again, navigate to second item with ArrowDown x2, press Enter to select.
    input.dispatch('input');
    await new Promise((r) => setTimeout(r, 25));
    input.dispatch('keydown', { key: 'ArrowDown' });
    input.dispatch('keydown', { key: 'ArrowDown' });
    input.dispatch('keydown', { key: 'Enter' });
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(selected.length, 1);
    assert.equal(selected[0].formatted, '200 Rue Peel, Montréal, QC H3A 1W5');
    assert.equal(selected[0].place.name, 'Pharmacie Peel');
    assert.equal(listEl.hidden, true);

    detach();
    assert.equal(input.listeners.get('keydown')?.size ?? 0, 0);
    assert.equal(input.listeners.get('input')?.size ?? 0, 0);
    assert.equal(docListeners.get('click')?.size ?? 0, 0);
  } finally {
    resetPlacesStatusCache();
    globalThis.fetch = prevFetch;
    globalThis.document = prevDoc;
  }
});

test('formatPlacePhone and isPharmacyPlace normalize QC phones and reject malformed or bare-street matches', () => {
  assert.equal(formatPlacePhone({ phone: '5143743611', formattedPhone: '(514) 374-3611' }), '(514) 374-3611');
  assert.equal(formatPlacePhone({ phone: '+1 418-842-3627' }), '(418) 842-3627');
  assert.equal(formatPlacePhone({ formattedPhone: '(043) 741441' }), '');
  assert.equal(formatPlacePhone(null), '');

  assert.equal(isPharmacyPlace({ isPharmacy: true, name: 'PJC Jean Coutu' }, { street: '3245 Rue Masson' }), true);
  assert.equal(isPharmacyPlace({ isPharmacy: false, name: '3000 R. Saint-Denis' }, { street: '3000 Rue Saint-Denis' }), false);
  assert.equal(isPharmacyPlace({ name: 'Uniprix Masson' }, { street: '3245 Rue Masson' }), true);
  assert.equal(isPharmacyPlace({ name: '3245 Rue Masson' }, { street: '3245 Rue Masson' }), false);
});

test('selectItem optimistically fills input, toggles aria-busy and pending callbacks while fetchPlaceDetail runs', async () => {
  const prevFetch = globalThis.fetch;
  const prevDoc = globalThis.document;
  try {
    resetPlacesStatusCache();
    globalThis.document = {
      documentElement: { lang: 'fr-CA' },
      createElement: (tag) => createMockElement(tag),
      addEventListener() {},
      removeEventListener() {},
    };

    let resolveDetail = null;
    globalThis.fetch = async (url, init) => {
      if (url === '/api/places/search' && init.method === 'GET') {
        return new Response(JSON.stringify({ ok: true, enabled: true, stub: false }), { status: 200 });
      }
      if (url === '/api/places/search' && init.method === 'POST') {
        return new Response(JSON.stringify({
          ok: true,
          suggestions: [
            { placeId: 'pl_peel', text: '200 Rue Peel, Montréal' },
          ],
        }), { status: 200 });
      }
      if (url === '/api/places/detail' && init.method === 'POST') {
        return await new Promise((resolve) => {
          resolveDetail = resolve;
        });
      }
      return new Response('{}', { status: 404 });
    };

    const input = createMockElement('input', 'opt-address');
    const classes = new Set();
    input.classList = {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      contains: (name) => classes.has(name),
    };
    const listEl = createMockElement('div', 'opt-address-list');
    listEl.hidden = true;

    const events = [];
    const selected = [];
    const detach = attachPlacesAutocomplete({
      input,
      listEl,
      mode: 'address',
      debounceMs: 0,
      onPendingSelect: (item) => events.push(['pending-start', item.placeId, input.value, input.getAttribute('aria-busy')]),
      onPendingDone: (item) => events.push(['pending-done', item?.placeId ?? null, input.getAttribute('aria-busy')]),
      onSelect: (res) => {
        selected.push(res);
        events.push(['selected', res.formatted]);
      },
    });

    input.value = 'Peel';
    input.dispatch('input');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(listEl.children.length, 1);

    // Click suggestion while detail fetch stays pending.
    listEl.children[0].click();
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(listEl.hidden, true);
    assert.equal(input.value, '200 Rue Peel, Montréal');
    assert.equal(input.getAttribute('aria-busy'), 'true');
    assert.equal(classes.has('is-places-loading'), true);
    assert.equal(selected.length, 0);
    assert.deepEqual(events, [
      ['pending-start', 'pl_peel', '200 Rue Peel, Montréal', 'true'],
    ]);

    // Resolve detail lookup and confirm cleanup + onSelect.
    resolveDetail(new Response(JSON.stringify({
      ok: true,
      address: { street: '200 Rue Peel', city: 'Montréal', province: 'QC', postalCode: 'H3A 1W5' },
      place: { name: '200 Rue Peel' },
    }), { status: 200 }));
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(input.getAttribute('aria-busy'), null);
    assert.equal(classes.has('is-places-loading'), false);
    assert.equal(selected.length, 1);
    assert.equal(selected[0].formatted, '200 Rue Peel, Montréal, QC H3A 1W5');
    assert.deepEqual(events, [
      ['pending-start', 'pl_peel', '200 Rue Peel, Montréal', 'true'],
      ['selected', '200 Rue Peel, Montréal, QC H3A 1W5'],
      ['pending-done', 'pl_peel', null],
    ]);

    // Also verify cleanup runs when detail lookup returns non-ok.
    input.value = 'Peel';
    input.dispatch('input');
    await new Promise((r) => setTimeout(r, 20));
    listEl.children[0].click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(input.getAttribute('aria-busy'), 'true');
    resolveDetail(new Response(JSON.stringify({ ok: false }), { status: 200 }));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(input.getAttribute('aria-busy'), null);
    assert.equal(classes.has('is-places-loading'), false);
    assert.equal(selected.length, 1);

    detach();
  } finally {
    resetPlacesStatusCache();
    globalThis.fetch = prevFetch;
    globalThis.document = prevDoc;
  }
});

test('handoff-disabled response caches handoffDisabled across searchPlaces and fetchPlaceDetail until resetPlacesStatusCache', async () => {
  const prevFetch = globalThis.fetch;
  try {
    resetPlacesStatusCache();
    const hfCalls = [];
    const fetchCalls = [];
    const handoffFetch = async (action, payload) => {
      hfCalls.push({ action, payload });
      return { ok: false, code: 'handoff-disabled' };
    };
    globalThis.fetch = async (url, init) => {
      fetchCalls.push({ url, method: init.method });
      if (url === '/api/places/search' && init.method === 'GET') {
        return new Response(JSON.stringify({ ok: true, enabled: true, stub: false }), { status: 200 });
      }
      if (url === '/api/places/search' && init.method === 'POST') {
        return new Response(JSON.stringify({ ok: true, suggestions: [{ placeId: 'p_qc', text: '100 Rue Principale, Québec' }] }), { status: 200 });
      }
      if (url === '/api/places/detail' && init.method === 'POST') {
        return new Response(JSON.stringify({ ok: true, address: { street: '100 Rue Principale', city: 'Québec', province: 'QC', postalCode: 'G1R 1A1' } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    const firstSearch = await searchPlaces({ query: '100 Rue', mode: 'address', handoffFetch });
    assert.equal(firstSearch.ok, true);
    assert.equal(hfCalls.length, 1);
    assert.equal(hfCalls[0].action, 'address-search');

    // Subsequent searchPlaces and fetchPlaceDetail must skip handoffFetch completely.
    const secondSearch = await searchPlaces({ query: '200 Rue', mode: 'address', handoffFetch: () => handoffFetch });
    assert.equal(secondSearch.ok, true);
    const detail = await fetchPlaceDetail({ placeId: 'p_qc', mode: 'address', handoffFetch });
    assert.equal(detail.address.city, 'Québec');
    assert.equal(hfCalls.length, 1, 'handoffFetch should be skipped once handoffDisabled is cached');
    assert.equal(fetchCalls.filter((c) => c.url === '/api/places/search' && c.method === 'POST').length, 2);
    assert.equal(fetchCalls.filter((c) => c.url === '/api/places/detail' && c.method === 'POST').length, 1);

    // resetPlacesStatusCache clears handoffDisabled so fetchPlaceDetail probes handoffFetch again and caches on disabled.
    resetPlacesStatusCache();
    const detailAfterReset = await fetchPlaceDetail({ placeId: 'p_qc', mode: 'address', handoffFetch });
    assert.equal(detailAfterReset.address.postalCode, 'G1R 1A1');
    assert.equal(hfCalls.length, 2);
    assert.equal(hfCalls[1].action, 'address-detail');

    const thirdSearch = await searchPlaces({ query: '300 Rue', mode: 'address', handoffFetch });
    assert.equal(thirdSearch.ok, true);
    assert.equal(hfCalls.length, 2, 'fetchPlaceDetail handoff-disabled must also cache handoffDisabled');
  } finally {
    resetPlacesStatusCache();
    globalThis.fetch = prevFetch;
  }
});
