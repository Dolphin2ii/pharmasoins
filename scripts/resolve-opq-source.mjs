#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { acquire, pageInput } from './opq-excerpts.mjs';
import { ingest } from './intake.mjs';
const exec = promisify(execFile);

// Retrieve only named authoritative originals; never follow model-supplied URLs or bypass refusals.
export async function resolveOpqSource({ id, pages, stage = false, fetchOriginal = acquire, readPage, intake = ingest } = {}) {
  if (!Array.isArray(pages) || pages.length < 1 || pages.length > 10 || new Set(pages).size !== pages.length || pages.some(p => !Number.isInteger(p) || p < 1 || p > 1000)) throw new Error('Select 1..10 distinct PDF pages');
  const original = await fetchOriginal(id);
  if (original.metadataBlocked) throw new Error('Original metadata privacy refusal');
  const selected = new Map();
  for (const page of [...pages].sort((a, b) => a - b)) {
    const text = readPage ? await readPage(original, page) : (await exec('pdftotext', ['-f', String(page), '-l', String(page), '-layout', '-enc', 'UTF-8', original.originalFile, '-'], { timeout: 30000, maxBuffer: 256 * 1024 })).stdout.replace(/\f$/, '');
    const input = pageInput(original, page, text);
    selected.set(page, input.text.slice(page - 1));
  }
  const text = Array.from({ length: Math.max(...pages) }, (_, index) => selected.get(index + 1) || '').join('\f');
  if (Buffer.byteLength(text) > 256 * 1024) throw new Error('Selected evidence exceeds 256 KiB');
  const result = await intake({ text, source: original.url, name: `opq-${id}-evidence` }, { dryRun: !stage });
  // Rights are derived from the receipt-bound source, not a model or official-host assumption.
  if (stage && result.status === 'written' && result.shared === false && result.layer === 'working-memory') {
    const raw = await fs.readFile(result.jsonldPath, 'utf8');
    const source = JSON.parse(raw);
    const permission = 'La reproduction partielle de ce document est autorisée à condition d’en mentionner la source.';
    const segment = source['@graph'].findIndex(entity => entity.sourceQuote?.match(/La reproduction partielle[\s\S]{0,200}?source\./)?.[0]?.replace(/\s+/g, ' ').trim() === permission);
    if (segment >= 0) {
      const quote = source['@graph'][segment].sourceQuote.match(/La reproduction partielle[\s\S]{0,200}?source\./)[0];
      const record = { version: 1, sourceHash: createHash('sha256').update(raw).digest('hex'), authoritativeOriginal: true, reuseScope: 'public-evidence-excerpts-and-derived-claims', permission: 'permitted', sourceUrls: [original.url], policy: 'OPQ-partial-reproduction', rightsEvidence: { segment, quote, url: original.url, locator: `Original OPQ PDF page ${source['@graph'][segment].pageNumber}; reproduction notice` }, attribution: `Ordre des pharmaciens du Québec. ${original.url}` };
      const file = path.join(path.dirname(result.jsonldPath), 'publication-eligibility.json');
      await fs.writeFile(file, JSON.stringify(record, null, 2) + '\n', { mode: 0o600, flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    }
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length < 2 || args.length > 3 || (args[2] !== undefined && args[2] !== '--stage')) throw new Error('Usage: resolve-opq-source.mjs SOURCE PAGE,PAGE [--stage]');
  resolveOpqSource({ id: args[0], pages: args[1].split(',').map(Number), stage: args[2] === '--stage' }).then(result => console.log(JSON.stringify(result, null, 2))).catch(() => { console.error('Bounded source resolution failed; inspect acquisition/privacy limits privately.'); process.exitCode = 1; });
}
