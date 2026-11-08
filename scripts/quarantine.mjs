#!/usr/bin/env node
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadQuarantine, officialUrl, quarantineKey } from './collect.mjs';
import { verifySourceReceipt } from './source-integrity.mjs';
import { acquireOwnerLock, releaseOwnerLock } from './owner-lock.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_FILE = path.join(root, 'data', 'collector', 'quarantine.json');
const MAX_SOURCE = 32 * 1024 * 1024;
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);

async function noSymlinks(directory) {
  const resolved = path.resolve(directory);
  let current = path.parse(resolved).root;
  for (const part of resolved.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Quarantine directory must contain only real directories');
  }
  return resolved;
}

async function readBounded(file, limit = MAX_SOURCE) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('Invalid quarantine binding file');
    const bytes = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await handle.read(bytes, size, bytes.length - size, null);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > limit) throw new Error('Invalid quarantine binding file');
    return bytes.subarray(0, size).toString('utf8');
  } finally { await handle.close(); }
}

// The disposition binds an exact URL to an intact private quarantine folder and receipt.
async function verifyBinding({ url, slug, quarantineDir, stateFile }) {
  const canonical = officialUrl(url);
  if (!/^[a-z0-9][a-z0-9-]{0,199}$/.test(slug || '')) throw new Error('Invalid quarantine slug');
  const dir = await noSymlinks(quarantineDir);
  const source = JSON.parse(await readBounded(path.join(dir, `${slug}.jsonld`)));
  await verifySourceReceipt({ dir, slug, payload: source });
  const sourceUrl = source['@graph']?.[0]?.sourceDocument?.['@id'];
  let bound;
  try { bound = officialUrl(sourceUrl); } catch { bound = ''; }
  if (bound !== canonical) throw new Error('Quarantine source does not bind the exact URL');
  if (stateFile) {
    let state;
    try { state = JSON.parse(await readBounded(stateFile)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const document = state?.documents?.[canonical];
    if (document && document.slug !== slug) throw new Error('Collector state binds a different slug');
  }
  return canonical;
}

async function save(file, state) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const pending = path.join(path.dirname(file), `.${randomUUID()}.quarantine.tmp`);
  try {
    const handle = await fs.open(pending, 'wx', 0o600);
    try { await handle.writeFile(`${JSON.stringify(state, null, 2)}\n`); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(pending, file);
  } finally { await fs.rm(pending, { force: true }); }
}

async function mutate(file, change, { timeoutMs = 10000 } = {}) {
  const lock = await acquireOwnerLock(`${file}.lock`, { timeoutMs, busyError: 'Quarantine state is busy; retry later' });
  try {
    const state = await loadQuarantine(file);
    const next = await change(state);
    if (next === null) return state;
    await save(file, next);
    return next;
  } finally { await releaseOwnerLock(`${file}.lock`, lock); }
}

export async function addQuarantine({ file = DEFAULT_FILE, url, slug, quarantineDir, reason, owner, stateFile = path.join(root, 'data', 'collector', 'state.json'), timeoutMs = 10000 }) {
  if (!text(reason, 500) || !text(owner, 200)) throw new Error('A bounded reason and owner are required');
  let canonical;
  let added = false;
  const state = await mutate(file, async current => {
    // Bind against the collector's final state while holding the shared disposition lock; a
    // collector that changed the slug cannot leave a stale add able to commit.
    canonical = await verifyBinding({ url, slug, quarantineDir, stateFile });
    const key = quarantineKey(canonical);
    const existing = current.entries[key];
    if (existing) {
      if (existing.slug !== slug || existing.quarantineDir !== quarantineDir || existing.reason !== reason || existing.owner !== owner) throw new Error('A different quarantine disposition already exists; release it explicitly first');
      return null;
    }
    added = true;
    return { ...current, entries: { ...current.entries, [key]: { url: canonical, slug, quarantineDir, reason, owner, addedAt: new Date().toISOString() } } };
  }, { timeoutMs });
  return { status: added ? 'quarantined' : 'unchanged', entries: Object.keys(state.entries).length, released: state.released.length };
}

export async function releaseQuarantine({ file = DEFAULT_FILE, url, reason, owner, timeoutMs = 10000 }) {
  if (!text(reason, 500) || !text(owner, 200)) throw new Error('A bounded reason and owner are required');
  const canonical = officialUrl(url);
  let released = false;
  const state = await mutate(file, current => {
    const key = quarantineKey(canonical);
    const existing = current.entries[key];
    if (!existing) throw new Error('No active quarantine for this URL; nothing to release');
    released = true;
    const entries = { ...current.entries };
    delete entries[key];
    return { ...current, entries, released: [...current.released, { ...existing, releaseReason: reason, releaseOwner: owner, releasedAt: new Date().toISOString() }] };
  }, { timeoutMs });
  return { status: released ? 'released' : 'unchanged', entries: Object.keys(state.entries).length, released: state.released.length };
}

export async function listQuarantine({ file = DEFAULT_FILE } = {}) {
  const state = await loadQuarantine(file);
  return { version: state.version, entries: Object.values(state.entries), released: state.released };
}

function parse(args) {
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const [flag, inline] = args[index].split('=');
    if (!['--file', '--state', '--url', '--slug', '--dir', '--reason', '--owner'].includes(flag)) throw new Error(`Unknown option: ${flag}`);
    const value = inline ?? args[++index];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${flag}`);
    options[flag.slice(2)] = value;
  }
  return options;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const options = parse(rest);
  if (command === 'list') {
    console.log(JSON.stringify(await listQuarantine({ file: options.file || DEFAULT_FILE }), null, 2));
  } else if (command === 'add') {
    console.log(JSON.stringify(await addQuarantine({ file: options.file || DEFAULT_FILE, stateFile: options.state || path.join(root, 'data', 'collector', 'state.json'), url: options.url, slug: options.slug, quarantineDir: options.dir, reason: options.reason, owner: options.owner }), null, 2));
  } else if (command === 'release') {
    console.log(JSON.stringify(await releaseQuarantine({ file: options.file || DEFAULT_FILE, url: options.url, reason: options.reason, owner: options.owner }), null, 2));
  } else throw new Error('Usage: quarantine.mjs list|add|release [--file PATH] [--url URL --slug SLUG --dir PATH --reason TEXT --owner NAME]');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
