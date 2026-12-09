// Shared client-side Google Places API (New) autocomplete helper for Québec addresses and pharmacies.
// Calls same-origin `/api/places/search` and `/api/places/detail` (with optional fallback to Worker
// `handoffFetch` in cloud mode), keeping all Google API keys strictly server-side.

let cachedStatusPromise = null;
let handoffDisabled = false;
let instanceSeq = 0;

export function resetPlacesStatusCache() {
  cachedStatusPromise = null;
  handoffDisabled = false;
}

export async function getPlacesStatus() {
  if (typeof fetch !== 'function') return { ok: false, enabled: false, stub: false };
  if (!cachedStatusPromise) {
    cachedStatusPromise = fetch('/api/places/search', { method: 'GET', cache: 'no-store' })
      .then(async (resp) => (resp.ok ? await resp.json() : { ok: false, enabled: false, stub: false }))
      .catch(() => ({ ok: false, enabled: false, stub: false }));
  }
  const status = await cachedStatusPromise;
  return {
    ok: Boolean(status?.ok),
    enabled: Boolean(status?.enabled),
    stub: Boolean(status?.stub),
  };
}

export function formatQuebecAddress(address) {
  if (!address || typeof address !== 'object') return '';
  const street = String(address.street ?? '').trim();
  const city = String(address.city ?? '').trim();
  const province = String(address.province ?? 'QC').trim().toUpperCase() || 'QC';
  const postalCode = String(address.postalCode ?? '').trim().toUpperCase();
  if (!street || !city) return street || city || '';
  return `${street}, ${city}, ${province}${postalCode ? ` ${postalCode}` : ''}`.replace(/\s+/g, ' ').trim();
}

export function formatPlacePhone(place) {
  if (!place || typeof place !== 'object') return '';
  const candidates = [place.phone, place.formattedPhone];
  for (const raw of candidates) {
    let digits = String(raw ?? '').replace(/\D/g, '');
    if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1);
    if (digits.length === 10) {
      return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    }
  }
  return '';
}

export function isPharmacyPlace(place, address = null) {
  if (!place || typeof place !== 'object') return false;
  if (typeof place.isPharmacy === 'boolean') return place.isPharmacy;
  const name = String(place.name ?? '').trim();
  if (!name) return false;
  const street = String(address?.street ?? '').trim();
  return Boolean(!street || name.toLowerCase() !== street.toLowerCase());
}

export async function searchPlaces({ query, mode = 'pharmacy', lang = 'fr', handoffFetch = null } = {}) {
  const clean = String(query ?? '').trim();
  if (clean.length < 3) return { ok: true, suggestions: [] };
  const resolveHandoff = handoffDisabled
    ? null
    : (typeof handoffFetch === 'function' && handoffFetch.length === 0 ? handoffFetch() : handoffFetch);
  if (!handoffDisabled && typeof resolveHandoff === 'function') {
    const action = mode === 'address' ? 'address-search' : 'pharmacy-address-search';
    const hfRes = await resolveHandoff(action, { query: clean, lang }).catch(() => null);
    if (hfRes?.ok) return hfRes;
    if (hfRes?.code === 'handoff-disabled') handoffDisabled = true;
  }
  if (typeof fetch === 'function') {
    try {
      const status = await getPlacesStatus();
      if (!status.enabled) return null;
      const resp = await fetch('/api/places/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ query: clean, mode: mode === 'address' ? 'address' : 'pharmacy', lang }),
      });
      if (resp.ok) return await resp.json();
    } catch { /* fall through */ }
  }
  return null;
}

export async function fetchPlaceDetail({ placeId, mode = 'pharmacy', handoffFetch = null } = {}) {
  if (!placeId) return null;
  const resolveHandoff = handoffDisabled
    ? null
    : (typeof handoffFetch === 'function' && handoffFetch.length === 0 ? handoffFetch() : handoffFetch);
  if (!handoffDisabled && typeof resolveHandoff === 'function') {
    const action = mode === 'address' ? 'address-detail' : 'pharmacy-address-detail';
    const hfRes = await resolveHandoff(action, { placeId }).catch(() => null);
    if (hfRes?.ok) return hfRes;
    if (hfRes?.code === 'handoff-disabled') handoffDisabled = true;
  }
  if (typeof fetch === 'function') {
    try {
      const resp = await fetch('/api/places/detail', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ placeId }),
      });
      if (resp.ok) return await resp.json();
    } catch { /* fall through */ }
  }
  return null;
}

export function attachPlacesAutocomplete({
  input,
  listEl,
  mode = 'pharmacy',
  langFn = () => (document?.documentElement?.lang?.startsWith('en') ? 'en' : 'fr'),
  handoffFetch = null,
  minLength = 3,
  debounceMs = 240,
  onSelect,
  onInputChange,
  onPendingSelect,
  onPendingDone,
} = {}) {
  if (!input || !listEl) return () => {};
  let timer = null;
  let searchSeq = 0;
  let selectSeq = 0;
  let activeIndex = -1;
  const usesButtons = listEl.tagName === 'DIV';
  const baseId = listEl.id || `places-suggestions-${++instanceSeq}`;

  const getOptionNodes = () => [...listEl.querySelectorAll('[role="option"]')];

  const hide = () => {
    searchSeq += 1;
    activeIndex = -1;
    if (timer) globalThis.clearTimeout?.(timer);
    listEl.hidden = true;
    listEl.replaceChildren();
    input.setAttribute?.('aria-expanded', 'false');
    input.removeAttribute?.('aria-activedescendant');
  };

  const highlight = (idx) => {
    const options = getOptionNodes();
    if (!options.length) {
      activeIndex = -1;
      input.removeAttribute?.('aria-activedescendant');
      return;
    }
    const clamped = ((idx % options.length) + options.length) % options.length;
    activeIndex = clamped;
    options.forEach((node, i) => {
      node.setAttribute('aria-selected', i === clamped ? 'true' : 'false');
    });
    if (options[clamped]?.id) {
      input.setAttribute?.('aria-activedescendant', options[clamped].id);
    }
  };

  const selectItem = async (item) => {
    if (!item?.placeId) return;
    hide();
    const seq = ++selectSeq;
    input.value = String(item.text ?? '').trim();
    input.setAttribute?.('aria-busy', 'true');
    input.classList?.add?.('is-places-loading');
    onPendingSelect?.(item);
    try {
      const hf = handoffDisabled
        ? null
        : (typeof handoffFetch === 'function' && handoffFetch.length === 0 ? handoffFetch() : handoffFetch);
      const detail = await fetchPlaceDetail({ placeId: item.placeId, mode, handoffFetch: hf });
      if (seq !== selectSeq) return;
      if (!detail?.ok || !detail.address) return;
      const formatted = formatQuebecAddress(detail.address);
      await onSelect?.({
        address: detail.address,
        place: detail.place ?? null,
        formatted,
        item,
        input,
      });
    } finally {
      if (seq === selectSeq) {
        input.removeAttribute?.('aria-busy');
        input.classList?.remove?.('is-places-loading');
        onPendingDone?.(item);
      }
    }
  };

  const render = (items) => {
    listEl.replaceChildren();
    activeIndex = -1;
    input.removeAttribute?.('aria-activedescendant');
    let optIdx = 0;
    for (const item of (items || []).slice(0, 6)) {
      if (!item?.placeId) continue;
      const text = String(item.text ?? item.description ?? '').trim();
      if (!text) continue;
      const optionId = `${baseId}-opt-${optIdx}`;
      optIdx += 1;
      let wrapper;
      let target;
      if (usesButtons) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'places-suggestion-btn';
        btn.id = optionId;
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', 'false');
        btn.textContent = text;
        wrapper = btn;
        target = btn;
      } else {
        const li = document.createElement('li');
        li.id = optionId;
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', 'false');
        li.tabIndex = 0;
        li.textContent = text;
        wrapper = li;
        target = li;
      }
      target.addEventListener('click', () => { void selectItem(item); });
      target.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          void selectItem(item);
        } else if (event.key === 'ArrowDown') {
          event.preventDefault();
          const opts = getOptionNodes();
          const next = opts[(opts.indexOf(target) + 1) % opts.length];
          next?.focus?.();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          const opts = getOptionNodes();
          const prev = opts[(opts.indexOf(target) - 1 + opts.length) % opts.length];
          prev?.focus?.();
        } else if (event.key === 'Escape') {
          hide();
          input.focus?.();
        }
      });
      listEl.append(wrapper);
    }
    const hasItems = listEl.children.length > 0;
    listEl.hidden = !hasItems;
    input.setAttribute?.('aria-expanded', String(hasItems));
  };

  input.setAttribute?.('role', 'combobox');
  if (listEl.id) input.setAttribute?.('aria-controls', listEl.id);
  if (!listEl.getAttribute?.('role')) listEl.setAttribute?.('role', 'listbox');
  input.setAttribute?.('aria-autocomplete', 'list');
  input.setAttribute?.('aria-expanded', 'false');

  const onInputKeydown = (event) => {
    if (listEl.hidden) return;
    const options = getOptionNodes();
    if (!options.length) return;
    if (event.key === 'Escape') {
      hide();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      highlight(activeIndex < 0 ? 0 : activeIndex + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      highlight(activeIndex <= 0 ? options.length - 1 : activeIndex - 1);
    } else if (event.key === 'Enter' && activeIndex >= 0 && options[activeIndex]) {
      event.preventDefault();
      options[activeIndex].click();
    }
  };

  const onDocClick = (event) => {
    if (event.target !== input && !listEl.contains?.(event.target)) hide();
  };

  const onInput = () => {
    const wasPending = input.getAttribute?.('aria-busy') === 'true';
    selectSeq += 1;
    if (wasPending) {
      input.removeAttribute?.('aria-busy');
      input.classList?.remove?.('is-places-loading');
      onPendingDone?.(null);
    }
    onInputChange?.(input.value);
    hide();
    const query = String(input.value ?? '').trim();
    if (query.length < minLength) return;
    const seq = ++searchSeq;
    const hf = handoffDisabled
      ? null
      : (typeof handoffFetch === 'function' && handoffFetch.length === 0 ? handoffFetch() : handoffFetch);
    timer = globalThis.setTimeout?.(async () => {
      const res = await searchPlaces({ query, mode, lang: langFn(), handoffFetch: hf });
      if (seq !== searchSeq) return;
      if (!res?.ok || !Array.isArray(res.suggestions)) {
        hide();
        return;
      }
      render(res.suggestions);
    }, debounceMs);
  };

  input.addEventListener?.('keydown', onInputKeydown);
  input.addEventListener?.('input', onInput);
  document?.addEventListener?.('click', onDocClick);

  return () => {
    hide();
    input.removeEventListener?.('keydown', onInputKeydown);
    input.removeEventListener?.('input', onInput);
    document?.removeEventListener?.('click', onDocClick);
  };
}
