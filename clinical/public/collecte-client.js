// Shared browser helpers. No analytics, no external request, no third-party script.
export async function api(path, { method = 'GET', body, csrf } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (csrf) headers['x-collecte-csrf'] = csrf;
  try {
    const response = await fetch(path, {
      method, headers, credentials: 'same-origin', cache: 'no-store',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data;
    try { data = await response.json(); } catch { data = { ok: false, code: 'invalid-response' }; }
    return { status: response.status, ...data };
  } catch {
    return { status: 0, ok: false, code: 'network' };
  }
}

export const store = {
  get(key) { try { return sessionStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { sessionStorage.setItem(key, value); } catch { /* storage unavailable */ } },
  remove(key) { try { sessionStorage.removeItem(key); } catch { /* storage unavailable */ } },
};

export const byId = (id) => document.getElementById(id);

export function show(element, visible) {
  if (element) element.classList.toggle('hidden', !visible);
}

export function text(id, value) {
  const element = typeof id === 'string' ? byId(id) : id;
  if (element) element.textContent = value;
}

export function clear(element) {
  while (element && element.firstChild) element.removeChild(element.firstChild);
}

export function node(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

export function message(id, value, error = false) {
  const element = byId(id);
  if (!element) return;
  element.textContent = value || '';
  element.classList.toggle('error', Boolean(value) && error);
  element.classList.toggle('ok', Boolean(value) && !error);
  element.classList.toggle('hidden', !value);
}

export function randomId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}
