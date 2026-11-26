// Windows CRLF checkouts must load the same assistant instruction sections as the LF file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadInstructions } from '../clinical/consultation/assistant.mjs';

test('instruction locales load from a CRLF copy of the authored file', () => {
  const source = fs.readFileSync(new URL('../clinical/consultation/assistant-instructions.md', import.meta.url), 'utf8');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pl67-crlf-'));
  const file = path.join(directory, 'assistant-instructions.md');
  try {
    fs.writeFileSync(file, source.replace(/\r?\n/g, '\r\n'), 'utf8');
    const loaded = loadInstructions(file);
    assert.ok(loaded.version.startsWith('Version:'));
    for (const locale of ['fr', 'en', 'vi', 'zh-Hans', 'zh-Hant', 'es', 'el', 'it']) {
      assert.equal(typeof loaded.opening[locale], 'string', `opening ${locale}`);
      assert.equal(typeof loaded.closing[locale], 'string', `closing ${locale}`);
      assert.equal(loaded.opening[locale].includes('\r'), false, `opening ${locale} kept CR`);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
