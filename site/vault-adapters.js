// Storage and sync adapters for the zero-install Pharmacy Vault.
// All adapters share one contract so the vault engine runs identically over:
//   1. SharedDirectoryAdapter (Chrome/Edge File System Access API on a LAN share or synced folder)
//   2. LanVaultAdapter (optional zero-workstation-install local LAN server + SSE push)
//   3. BrowserOnlyAdapter (IndexedDB fallback)
//   4. MemoryVaultAdapter (deterministic multi-workstation tests)

const MONTH_DIR_RE = /^\d{4}-\d{2}$/;
const SAFE_FILE_RE = /^[A-Za-z0-9._-]+\.(?:enc|json)$/;
const BACKUP_FILE_RE = /^[A-Za-z0-9._-]+\.(?:psbackup\.enc|json)$/;
const HANDLE_DB = 'pharmasoins_vault_handles_v1';
const CACHE_DB = 'pharmasoins_vault_cache_v1';
const BROWSER_DB = 'pharmasoins_vault_browser_v1';
const CHECKPOINT_DB = 'pharmasoins_vault_checkpoints_v1';
const BACKUP_PREFS_PREFIX = 'ps_vault_backup_prefs_v1:';
const BACKUP_SCHEDULES = new Set(['off', 'on-change', 'hourly', 'daily', 'on-lock']);

function assertRelEventPath(relPath) {
  const parts = String(relPath ?? '').split('/');
  if (parts.length !== 2 || !MONTH_DIR_RE.test(parts[0]) || !SAFE_FILE_RE.test(parts[1])) {
    throw new Error('vault-path-invalid');
  }
  return parts;
}

function assertFileName(name) {
  const clean = String(name ?? '');
  if (!SAFE_FILE_RE.test(clean) || clean.includes('..') || clean.includes('/') || clean.includes('\\')) {
    throw new Error('vault-path-invalid');
  }
  return clean;
}

function openIdb(dbName, stores) {
  if (typeof globalThis.indexedDB?.open !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = globalThis.indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const store of stores) {
          if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(dbName, store, key) {
  const db = await openIdb(dbName, [store]);
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readonly');
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(dbName, store, key, value) {
  const db = await openIdb(dbName, [store]);
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDelete(dbName, store, key) {
  const db = await openIdb(dbName, [store]);
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbEntries(dbName, store) {
  const db = await openIdb(dbName, [store]);
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readonly');
      const objStore = tx.objectStore(store);
      const out = [];
      const req = objStore.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          out.push([cursor.key, cursor.value]);
          cursor.continue();
        } else {
          resolve(out);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function hasDirectoryPickerSupport() {
  return typeof globalThis.showDirectoryPicker === 'function';
}

export async function loadSavedDirectoryHandle(slot = 'vault') {
  return idbGet(HANDLE_DB, 'handles', slot);
}

export async function saveDirectoryHandle(handle, slot = 'vault') {
  return idbSet(HANDLE_DB, 'handles', slot, handle);
}

export async function clearSavedDirectoryHandle(slot = 'vault') {
  return idbDelete(HANDLE_DB, 'handles', slot);
}

export async function loadEncryptedCache(vaultId) {
  if (!vaultId) return null;
  return idbGet(CACHE_DB, 'caches', `vault:${vaultId}`);
}

export async function saveEncryptedCache(vaultId, sealed) {
  if (!vaultId || !sealed) return false;
  return idbSet(CACHE_DB, 'caches', `vault:${vaultId}`, sealed);
}

async function ensureDir(rootHandle, segments, create) {
  let current = rootHandle;
  for (const segment of segments) {
    current = await current.getDirectoryHandle(segment, { create });
  }
  return current;
}

async function readJsonFromHandle(dirHandle, fileName) {
  try {
    const fileHandle = await dirHandle.getFileHandle(fileName, { create: false });
    const file = await fileHandle.getFile();
    return JSON.parse(await file.text());
  } catch (err) {
    if (err?.name === 'NotFoundError') return null;
    throw err;
  }
}

async function writeJsonToHandle(dirHandle, fileName, obj) {
  const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(JSON.stringify(obj));
    await writable.close();
  } catch (err) {
    try { await writable.abort(); } catch { /* ignore */ }
    throw err;
  }
}

/**
 * Option 1 adapter: Chrome/Edge File System Access API pointed directly at a shared pharmacy folder.
 * UI reads/searches stay fast in memory / local encrypted IndexedDB while the folder receives only
 * immutable ~1 KB encrypted event files and periodic compacted snapshots.
 */
export class SharedDirectoryAdapter {
  constructor(handle) {
    if (!handle) throw new Error('directory-handle-required');
    this.kind = 'directory';
    this.handle = handle;
    this.label = `Dossier partagé · ${handle.name || 'PharmaSoins'}`;
  }

  async reconnect() {
    if (typeof this.handle.queryPermission !== 'function') return true;
    const opts = { mode: 'readwrite' };
    if ((await this.handle.queryPermission(opts)) === 'granted') return true;
    if (typeof this.handle.requestPermission === 'function') {
      return (await this.handle.requestPermission(opts)) === 'granted';
    }
    return false;
  }

  async readMeta() {
    return readJsonFromHandle(this.handle, 'vault.meta.json');
  }

  async writeMeta(meta) {
    await ensureDir(this.handle, ['events'], true);
    await ensureDir(this.handle, ['snapshots'], true);
    await ensureDir(this.handle, ['inbox'], true);
    await writeJsonToHandle(this.handle, 'vault.meta.json', meta);
  }

  async listEventFiles(months = null) {
    let eventsDir;
    try {
      eventsDir = await this.handle.getDirectoryHandle('events', { create: false });
    } catch (err) {
      if (err?.name === 'NotFoundError') return [];
      throw err;
    }
    const targetMonths = [];
    if (Array.isArray(months)) {
      for (const m of months) if (MONTH_DIR_RE.test(String(m ?? ''))) targetMonths.push(String(m));
    } else {
      for await (const [name, entry] of eventsDir.entries()) {
        if (entry?.kind === 'directory' && MONTH_DIR_RE.test(name)) targetMonths.push(name);
      }
    }
    targetMonths.sort();
    const out = [];
    for (const month of targetMonths) {
      let monthDir;
      try {
        monthDir = await eventsDir.getDirectoryHandle(month, { create: false });
      } catch (err) {
        if (err?.name === 'NotFoundError') continue;
        throw err;
      }
      const names = [];
      for await (const [name, entry] of monthDir.entries()) {
        if (entry?.kind === 'file' && SAFE_FILE_RE.test(name)) names.push(`${month}/${name}`);
      }
      names.sort();
      out.push(...names);
    }
    return out;
  }

  async readEventFile(relPath) {
    const [month, file] = assertRelEventPath(relPath);
    let monthDir;
    try {
      monthDir = await ensureDir(this.handle, ['events', month], false);
    } catch (err) {
      if (err?.name === 'NotFoundError') return null;
      throw err;
    }
    return readJsonFromHandle(monthDir, file);
  }

  async writeEventFile(relPath, obj) {
    const [month, file] = assertRelEventPath(relPath);
    const monthDir = await ensureDir(this.handle, ['events', month], true);
    try {
      await monthDir.getFileHandle(file, { create: false });
      return; // Events are immutable; skip rewriting existing file.
    } catch (err) {
      if (err?.name !== 'NotFoundError') throw err;
    }
    await writeJsonToHandle(monthDir, file, obj);
  }

  async readLatestSnapshot() {
    let dir;
    try {
      dir = await this.handle.getDirectoryHandle('snapshots', { create: false });
    } catch (err) {
      if (err?.name === 'NotFoundError') return null;
      throw err;
    }
    return readJsonFromHandle(dir, 'latest.snapshot.enc');
  }

  async writeLatestSnapshot(obj) {
    const dir = await ensureDir(this.handle, ['snapshots'], true);
    await writeJsonToHandle(dir, 'latest.snapshot.enc', obj);
  }

  async listInboxFiles() {
    let dir;
    try {
      dir = await this.handle.getDirectoryHandle('inbox', { create: false });
    } catch (err) {
      if (err?.name === 'NotFoundError') return [];
      throw err;
    }
    const out = [];
    for await (const [name, entry] of dir.entries()) {
      if (entry?.kind === 'file' && SAFE_FILE_RE.test(name)) out.push(name);
    }
    out.sort();
    return out;
  }

  async readInboxFile(name) {
    const clean = assertFileName(name);
    let dir;
    try {
      dir = await this.handle.getDirectoryHandle('inbox', { create: false });
    } catch (err) {
      if (err?.name === 'NotFoundError') return null;
      throw err;
    }
    return readJsonFromHandle(dir, clean);
  }

  async writeInboxFile(name, obj) {
    const clean = assertFileName(name);
    const dir = await this.handle.getDirectoryHandle('inbox', { create: true });
    await writeJsonToHandle(dir, clean, obj);
  }

  async deleteInboxFile(name) {
    const clean = assertFileName(name);
    try {
      const dir = await this.handle.getDirectoryHandle('inbox', { create: false });
      await dir.removeEntry(clean);
    } catch (err) {
      if (err?.name !== 'NotFoundError') throw err;
    }
  }
}

/**
 * Write-only inbox adapter for Windows/Surface kiosk tablets using a shared folder.
 * Never reads or lists pharmacy events, snapshots, or metadata.
 */
export class SharedInboxAdapter {
  constructor(handle) {
    if (!handle) throw new Error('directory-handle-required');
    this.kind = 'folder-inbox';
    this.handle = handle;
  }

  async reconnect() {
    if (typeof this.handle.queryPermission !== 'function') return true;
    const opts = { mode: 'readwrite' };
    if ((await this.handle.queryPermission(opts)) === 'granted') return true;
    if (typeof this.handle.requestPermission === 'function') {
      return (await this.handle.requestPermission(opts)) === 'granted';
    }
    return false;
  }

  async writeInboxSubmission(fileName, envelope) {
    const clean = assertFileName(fileName);
    const targetDir = this.handle.name === 'inbox'
      ? this.handle
      : await this.handle.getDirectoryHandle('inbox', { create: true });
    await writeJsonToHandle(targetDir, clean, envelope);
  }
}

/**
 * Option 2 adapter: connects to a pharmacy's local LAN Vault server (`scripts/pharmacy-vault-server.mjs`)
 * over same-origin `/api/vault/*` endpoints + Server-Sent Events for sub-second sync across workstations and iPads.
 */
export class LanVaultAdapter {
  constructor({ baseUrl = '', label = 'Serveur local LAN' } = {}) {
    this.kind = 'lan';
    this.baseUrl = String(baseUrl || '').replace(/\/+$/, '');
    this.label = label;
  }

  static async detect(baseUrl = '') {
    const base = String(baseUrl || '').replace(/\/+$/, '');
    if (!base) {
      const host = String(globalThis.location?.hostname ?? '').toLowerCase();
      if (host === 'pharmasoins.ca' || host.endsWith('.pharmasoins.ca') || host.endsWith('.pages.dev')) {
        return { available: false };
      }
    }
    try {
      const res = await fetch(`${base}/api/vault/health`, { cache: 'no-store' });
      if (!res.ok) return { available: false };
      const data = await res.json();
      if (!data?.ok) return { available: false };
      return { available: true, ...data };
    } catch {
      return { available: false };
    }
  }

  async reconnect() {
    const health = await LanVaultAdapter.detect(this.baseUrl);
    return health.available === true;
  }

  async requestJson(path, options = {}) {
    const res = await fetch(`${this.baseUrl}/api/vault${path}`, {
      cache: 'no-store',
      ...options,
      headers: {
        ...(options.body ? { 'content-type': 'application/json' } : {}),
        ...(options.headers ?? {}),
      },
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      let code = `http-${res.status}`;
      try {
        const body = await res.json();
        if (body?.code) code = body.code;
      } catch { /* ignore */ }
      throw new Error(code);
    }
    return res.json();
  }

  async readMeta() {
    const data = await this.requestJson('/meta');
    return data?.meta ?? null;
  }

  async writeMeta(meta) {
    await this.requestJson('/meta', { method: 'PUT', body: JSON.stringify(meta) });
  }

  async listEventFiles(months = null) {
    const query = Array.isArray(months) && months.length
      ? `?months=${encodeURIComponent(months.join(','))}`
      : '';
    const data = await this.requestJson(`/events${query}`);
    return Array.isArray(data?.files) ? data.files : [];
  }

  async readEventFile(relPath) {
    const [month, file] = assertRelEventPath(relPath);
    const data = await this.requestJson(`/events/${month}/${encodeURIComponent(file)}`);
    return data?.sealed ?? null;
  }

  async writeEventFile(relPath, obj) {
    const [month, file] = assertRelEventPath(relPath);
    await this.requestJson(`/events/${month}/${encodeURIComponent(file)}`, {
      method: 'PUT',
      body: JSON.stringify(obj),
    });
  }

  async readLatestSnapshot() {
    const data = await this.requestJson('/snapshot');
    return data?.snapshot ?? null;
  }

  async writeLatestSnapshot(obj) {
    await this.requestJson('/snapshot', { method: 'PUT', body: JSON.stringify(obj) });
  }

  async listInboxFiles() {
    const data = await this.requestJson('/inbox');
    return Array.isArray(data?.files) ? data.files : [];
  }

  async readInboxFile(name) {
    const clean = assertFileName(name);
    const data = await this.requestJson(`/inbox/${encodeURIComponent(clean)}`);
    return data?.envelope ?? null;
  }

  async writeInboxFile(name, obj) {
    const clean = assertFileName(name);
    await this.requestJson(`/inbox/${encodeURIComponent(clean)}`, {
      method: 'PUT',
      body: JSON.stringify(obj),
    });
  }

  async deleteInboxFile(name) {
    const clean = assertFileName(name);
    await fetch(`${this.baseUrl}/api/vault/inbox/${encodeURIComponent(clean)}`, {
      method: 'DELETE',
      cache: 'no-store',
    });
  }

  subscribe(onChange) {
    if (typeof globalThis.EventSource !== 'function' || typeof onChange !== 'function') return () => {};
    let closed = false;
    let source = null;
    const connect = () => {
      if (closed) return;
      source = new globalThis.EventSource(`${this.baseUrl}/api/vault/stream`);
      const notify = () => { if (!closed) onChange(); };
      source.addEventListener('event', notify);
      source.addEventListener('snapshot', notify);
      source.addEventListener('inbox', notify);
      source.addEventListener('meta', notify);
      source.onerror = () => {
        if (closed) return;
        source?.close();
        setTimeout(() => { if (!closed) connect(); }, 3000);
      };
    };
    connect();
    return () => {
      closed = true;
      source?.close();
    };
  }
}

/**
 * Browser-local IndexedDB adapter for evaluation / single-PC setups (upgradeable at any time via export/restore).
 * Uses BroadcastChannel to keep multiple open tabs on the same browser synchronized in real time.
 */
export class BrowserOnlyAdapter {
  constructor(namespace = 'default') {
    this.kind = 'browser';
    this.namespace = String(namespace || 'default');
    this.label = 'Ce navigateur (IndexedDB local)';
    this.mem = new Map();
    this.channel = typeof globalThis.BroadcastChannel === 'function'
      ? new globalThis.BroadcastChannel(`pharmasoins-vault:${this.namespace}`)
      : null;
  }

  keyFor(kind, sub = '') {
    return `${this.namespace}:${kind}:${sub}`;
  }

  async putItem(key, value) {
    this.mem.set(key, structuredClone(value));
    await idbSet(BROWSER_DB, 'kv', key, value);
    this.channel?.postMessage({ type: 'changed', key });
  }

  async getItem(key) {
    const stored = await idbGet(BROWSER_DB, 'kv', key);
    if (stored !== null && stored !== undefined) return stored;
    return this.mem.has(key) ? structuredClone(this.mem.get(key)) : null;
  }

  async delItem(key) {
    this.mem.delete(key);
    await idbDelete(BROWSER_DB, 'kv', key);
    this.channel?.postMessage({ type: 'changed', key });
  }

  async listKeysWithPrefix(prefix) {
    const idbRows = await idbEntries(BROWSER_DB, 'kv');
    const keys = new Set();
    if (idbRows) {
      for (const [key] of idbRows) if (typeof key === 'string' && key.startsWith(prefix)) keys.add(key);
    }
    for (const key of this.mem.keys()) if (key.startsWith(prefix)) keys.add(key);
    return [...keys].sort();
  }

  async reconnect() { return true; }
  async readMeta() { return this.getItem(this.keyFor('meta')); }
  async writeMeta(meta) { return this.putItem(this.keyFor('meta'), meta); }

  async listEventFiles(months = null) {
    const prefix = this.keyFor('event', '');
    const keys = await this.listKeysWithPrefix(prefix);
    const filterSet = Array.isArray(months) ? new Set(months) : null;
    const files = [];
    for (const key of keys) {
      const rel = key.slice(prefix.length);
      const [month] = rel.split('/');
      if (!filterSet || filterSet.has(month)) files.push(rel);
    }
    return files.sort();
  }

  async readEventFile(relPath) {
    assertRelEventPath(relPath);
    return this.getItem(this.keyFor('event', relPath));
  }

  async writeEventFile(relPath, obj) {
    assertRelEventPath(relPath);
    const existing = await this.readEventFile(relPath);
    if (existing) return;
    await this.putItem(this.keyFor('event', relPath), obj);
  }

  async readLatestSnapshot() { return this.getItem(this.keyFor('snapshot')); }
  async writeLatestSnapshot(obj) { return this.putItem(this.keyFor('snapshot'), obj); }

  async listInboxFiles() {
    const prefix = this.keyFor('inbox', '');
    const keys = await this.listKeysWithPrefix(prefix);
    return keys.map((k) => k.slice(prefix.length)).sort();
  }

  async readInboxFile(name) {
    const clean = assertFileName(name);
    return this.getItem(this.keyFor('inbox', clean));
  }

  async writeInboxFile(name, obj) {
    const clean = assertFileName(name);
    await this.putItem(this.keyFor('inbox', clean), obj);
  }

  async deleteInboxFile(name) {
    const clean = assertFileName(name);
    await this.delItem(this.keyFor('inbox', clean));
  }

  subscribe(onChange) {
    if (!this.channel || typeof onChange !== 'function') return () => {};
    const handler = () => onChange();
    this.channel.addEventListener('message', handler);
    return () => this.channel.removeEventListener('message', handler);
  }
}

/**
 * In-memory shared store adapter for multi-workstation Node tests.
 */
export function createSharedMemoryStore() {
  return {
    meta: null,
    events: new Map(),
    snapshot: null,
    inbox: new Map(),
    listeners: new Set(),
    notify() {
      for (const fn of this.listeners) {
        try { fn(); } catch { /* ignore */ }
      }
    },
  };
}

export class MemoryVaultAdapter {
  constructor(store = createSharedMemoryStore(), label = 'Memory') {
    this.kind = 'memory';
    this.store = store;
    this.label = label;
  }

  async reconnect() { return true; }
  async readMeta() { return this.store.meta ? structuredClone(this.store.meta) : null; }
  async writeMeta(meta) {
    this.store.meta = structuredClone(meta);
    this.store.notify();
  }

  async listEventFiles(months = null) {
    const filterSet = Array.isArray(months) ? new Set(months) : null;
    const files = [];
    for (const rel of this.store.events.keys()) {
      const [month] = rel.split('/');
      if (!filterSet || filterSet.has(month)) files.push(rel);
    }
    return files.sort();
  }

  async readEventFile(relPath) {
    assertRelEventPath(relPath);
    const val = this.store.events.get(relPath);
    return val ? structuredClone(val) : null;
  }

  async writeEventFile(relPath, obj) {
    assertRelEventPath(relPath);
    if (!this.store.events.has(relPath)) {
      this.store.events.set(relPath, structuredClone(obj));
      this.store.notify();
    }
  }

  async readLatestSnapshot() {
    return this.store.snapshot ? structuredClone(this.store.snapshot) : null;
  }

  async writeLatestSnapshot(obj) {
    this.store.snapshot = structuredClone(obj);
    this.store.notify();
  }

  async listInboxFiles() {
    return [...this.store.inbox.keys()].sort();
  }

  async readInboxFile(name) {
    const clean = assertFileName(name);
    const val = this.store.inbox.get(clean);
    return val ? structuredClone(val) : null;
  }

  async writeInboxFile(name, obj) {
    const clean = assertFileName(name);
    this.store.inbox.set(clean, structuredClone(obj));
    this.store.notify();
  }

  async deleteInboxFile(name) {
    const clean = assertFileName(name);
    if (this.store.inbox.delete(clean)) this.store.notify();
  }

  subscribe(onChange) {
    if (typeof onChange !== 'function') return () => {};
    this.store.listeners.add(onChange);
    return () => this.store.listeners.delete(onChange);
  }
}

export const VAULT_HANDOFF_SESSION_KEY = 'ps_vault_handoff_v1';
export const PENDING_CLAIM_SESSION_KEY = 'ps_pending_claim_ref';

export function setVaultHandoffSession({ mode, secret, pharmacyName = '' }) {
  try {
    sessionStorage.setItem(VAULT_HANDOFF_SESSION_KEY, JSON.stringify({
      mode: mode || 'lan',
      secret: String(secret ?? ''),
      pharmacyName: String(pharmacyName ?? ''),
      createdAt: Date.now(),
    }));
  } catch { /* sessionStorage unavailable */ }
}

export function takeVaultHandoffSession() {
  try {
    const raw = sessionStorage.getItem(VAULT_HANDOFF_SESSION_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(VAULT_HANDOFF_SESSION_KEY);
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.secret !== 'string' || !parsed.secret) return null;
    if (Date.now() - Number(parsed.createdAt ?? 0) > 10 * 60_000) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function stashPendingClaimRef(value) {
  const clean = String(value ?? '').trim();
  if (!clean) return;
  try { sessionStorage.setItem(PENDING_CLAIM_SESSION_KEY, clean); } catch { /* ignore */ }
}

export function peekPendingClaimRef() {
  const fromHash = () => {
    try {
      const h = new URLSearchParams(String(location.hash ?? '').replace(/^#/, ''));
      const q = (h.get('q') ?? '').trim();
      if (q.startsWith('PSQ1:')) return q;
      const v = (h.get('v') ?? '').trim();
      if (v.startsWith('PSV1:')) return v;
      const r = (h.get('r') ?? '').trim();
      if (/^[a-f0-9]{64}$/.test(r)) return r;
    } catch { /* ignore */ }
    return '';
  };
  const hashed = fromHash();
  if (hashed) return hashed;
  try {
    return String(sessionStorage.getItem(PENDING_CLAIM_SESSION_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function takePendingClaimRef() {
  const found = peekPendingClaimRef();
  try { sessionStorage.removeItem(PENDING_CLAIM_SESSION_KEY); } catch { /* ignore */ }
  return found;
}

export function defaultBackupPrefs() {
  return {
    schedule: 'daily',
    maxFiles: 30,
    checkpointsMax: 15,
    remindAfterDays: 7,
    lastAutoBackupAt: null,
    lastManualExportAt: null,
    lastCheckpointAt: null,
    lastAutoError: null,
  };
}

export function readBackupPrefs(vaultId) {
  const base = defaultBackupPrefs();
  if (!vaultId || typeof globalThis.localStorage?.getItem !== 'function') return base;
  try {
    const raw = globalThis.localStorage.getItem(`${BACKUP_PREFS_PREFIX}${vaultId}`);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return base;
    return {
      schedule: BACKUP_SCHEDULES.has(parsed.schedule) ? parsed.schedule : base.schedule,
      maxFiles: Number.isInteger(parsed.maxFiles) && parsed.maxFiles >= 1 && parsed.maxFiles <= 365 ? parsed.maxFiles : base.maxFiles,
      checkpointsMax: Number.isInteger(parsed.checkpointsMax) && parsed.checkpointsMax >= 1 && parsed.checkpointsMax <= 50 ? parsed.checkpointsMax : base.checkpointsMax,
      remindAfterDays: Number.isInteger(parsed.remindAfterDays) && parsed.remindAfterDays >= 0 && parsed.remindAfterDays <= 90 ? parsed.remindAfterDays : base.remindAfterDays,
      lastAutoBackupAt: typeof parsed.lastAutoBackupAt === 'number' ? parsed.lastAutoBackupAt : null,
      lastManualExportAt: typeof parsed.lastManualExportAt === 'number' ? parsed.lastManualExportAt : null,
      lastCheckpointAt: typeof parsed.lastCheckpointAt === 'number' ? parsed.lastCheckpointAt : null,
      lastAutoError: typeof parsed.lastAutoError === 'string' ? parsed.lastAutoError : null,
    };
  } catch {
    return base;
  }
}

export function writeBackupPrefs(vaultId, patch) {
  if (!vaultId || typeof globalThis.localStorage?.setItem !== 'function') return defaultBackupPrefs();
  const next = { ...readBackupPrefs(vaultId), ...(patch && typeof patch === 'object' ? patch : {}) };
  if (!BACKUP_SCHEDULES.has(next.schedule)) next.schedule = 'daily';
  try {
    globalThis.localStorage.setItem(`${BACKUP_PREFS_PREFIX}${vaultId}`, JSON.stringify(next));
  } catch { /* quota or blocked storage */ }
  return next;
}

/**
 * Backup folder adapter over the browser File System Access API (`slot = 'backup'`).
 * Writes timestamped `.psbackup.enc` files into a chosen local/cloud-synced folder (OneDrive,
 * Google Drive, NAS, external drive) and automatically prunes older backups beyond retention.
 */
export class BackupDirectoryAdapter {
  constructor(handle) {
    if (!handle) throw new Error('backup-directory-handle-required');
    this.kind = 'backup-directory';
    this.handle = handle;
    this.label = handle.name || 'Dossier de sauvegarde';
  }

  async checkPermission({ prompt = false } = {}) {
    if (typeof this.handle.queryPermission !== 'function') return 'granted';
    const opts = { mode: 'readwrite' };
    const status = await this.handle.queryPermission(opts).catch(() => 'prompt');
    if (status === 'granted') return 'granted';
    if (prompt && typeof this.handle.requestPermission === 'function') {
      return await this.handle.requestPermission(opts).catch(() => 'denied');
    }
    return status;
  }

  async reconnect() {
    return (await this.checkPermission({ prompt: true })) === 'granted';
  }

  async writeBackupFile(fileName, obj) {
    const clean = String(fileName ?? '');
    if (!BACKUP_FILE_RE.test(clean) || clean.includes('..') || clean.includes('/') || clean.includes('\\')) {
      throw new Error('backup-path-invalid');
    }
    await writeJsonToHandle(this.handle, clean, obj);
  }

  async listBackupFiles() {
    const items = [];
    for await (const [name, entry] of this.handle.entries()) {
      if (entry?.kind !== 'file' || !BACKUP_FILE_RE.test(name)) continue;
      let size = null;
      let lastModified = null;
      try {
        const file = await entry.getFile();
        size = file.size;
        lastModified = file.lastModified;
      } catch { /* ignore file stat failure */ }
      items.push({ name, size, lastModified });
    }
    items.sort((a, b) => b.name.localeCompare(a.name));
    return items;
  }

  async readBackupFile(name) {
    const clean = String(name ?? '');
    if (!BACKUP_FILE_RE.test(clean) || clean.includes('..') || clean.includes('/') || clean.includes('\\')) {
      throw new Error('backup-path-invalid');
    }
    return readJsonFromHandle(this.handle, clean);
  }

  async pruneBackups(maxFiles = 30) {
    const limit = Math.max(1, Number(maxFiles) || 30);
    const items = await this.listBackupFiles();
    for (const stale of items.slice(limit)) {
      try { await this.handle.removeEntry(stale.name); } catch { /* ignore */ }
    }
  }
}

/**
 * Local IndexedDB encrypted checkpoint ring buffer so accidental edits, browser folder hiccups,
 * or restore operations always keep recent recoverable snapshots inside this browser.
 */
export class LocalCheckpointStore {
  constructor() {
    this.mem = new Map();
  }

  async saveCheckpoint(vaultId, backupObj, { reason = 'auto', maxCheckpoints = 15 } = {}) {
    if (!vaultId || !backupObj) return null;
    const ts = Date.now();
    const cleanReason = String(reason || 'auto').replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'auto';
    const id = `${vaultId}:${String(ts).padStart(15, '0')}_${cleanReason}`;
    const entry = {
      id,
      vaultId,
      ts,
      reason: cleanReason,
      exportedAt: backupObj.exportedAt ?? new Date(ts).toISOString(),
      revision: Number(backupObj.revision ?? 0),
      counts: backupObj.counts ?? { cases: 0, followUps: 0 },
      backup: backupObj,
    };
    this.mem.set(id, entry);
    await idbSet(CHECKPOINT_DB, 'checkpoints', id, entry);
    await this.pruneCheckpoints(vaultId, maxCheckpoints);
    return entry;
  }

  async listCheckpoints(vaultId = null) {
    const rows = await idbEntries(CHECKPOINT_DB, 'checkpoints');
    const combined = new Map();
    if (rows) {
      for (const [k, v] of rows) {
        if (typeof k === 'string' && v && typeof v === 'object') combined.set(k, v);
      }
    }
    for (const [k, v] of this.mem.entries()) combined.set(k, v);
    const prefix = vaultId ? `${vaultId}:` : '';
    const out = [];
    for (const [key, val] of combined.entries()) {
      if (prefix && !key.startsWith(prefix)) continue;
      out.push(val);
    }
    out.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
    return out;
  }

  async getCheckpoint(id) {
    if (!id) return null;
    const stored = await idbGet(CHECKPOINT_DB, 'checkpoints', id);
    if (stored) return stored;
    return this.mem.get(id) ?? null;
  }

  async deleteCheckpoint(id) {
    if (!id) return;
    this.mem.delete(id);
    await idbDelete(CHECKPOINT_DB, 'checkpoints', id);
  }

  async pruneCheckpoints(vaultId, maxCheckpoints = 15) {
    const limit = Math.max(1, Number(maxCheckpoints) || 15);
    const items = await this.listCheckpoints(vaultId);
    for (const stale of items.slice(limit)) {
      await this.deleteCheckpoint(stale.id);
    }
  }
}

/**
 * Probe zero-install vault backends (LAN server, granted shared folder, or browser IndexedDB)
 * and return the active adapter plus whether an initialized vault already exists.
 */
export async function detectVaultState() {
  const lan = await LanVaultAdapter.detect();
  if (lan.available) {
    const adapter = new LanVaultAdapter({ label: 'Serveur local LAN' });
    const meta = lan.hasMeta ? await adapter.readMeta().catch(() => null) : null;
    return { mode: 'lan', available: true, lan, adapter, meta, hasMeta: Boolean(meta || lan.hasMeta) };
  }
  const handle = await loadSavedDirectoryHandle().catch(() => null);
  if (handle && typeof handle.queryPermission === 'function') {
    const perm = await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt');
    if (perm === 'granted') {
      const adapter = new SharedDirectoryAdapter(handle);
      const meta = await adapter.readMeta().catch(() => null);
      if (meta) return { mode: 'folder', available: true, lan: { available: false }, adapter, meta, hasMeta: true };
    }
  }
  const browserAdapter = new BrowserOnlyAdapter();
  const browserMeta = await browserAdapter.readMeta().catch(() => null);
  return {
    mode: 'browser',
    available: true,
    lan: { available: false },
    adapter: browserAdapter,
    meta: browserMeta,
    hasMeta: Boolean(browserMeta),
  };
}
