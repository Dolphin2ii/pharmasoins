// Run the portable test set (default) or only the suites that need the dedicated clinical host.
// CI uses `npm run test:ci`; the full `npm test` remains available on the host.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const manifest = path.join(root, 'test/host-only-tests.txt');
const hostOnly = new Set(fs.readFileSync(manifest, 'utf8')
  .split(/\r?\n/)
  .filter((line) => line.trim() && !line.trim().startsWith('#'))
  .map((line) => line.split(' - ')[0].trim()));

for (const file of hostOnly) {
  if (!fs.existsSync(path.join(root, 'test', file))) throw new Error(`host-only suite missing: ${file}`);
}

const allFiles = fs.readdirSync(path.join(root, 'test'))
  .filter((file) => file.endsWith('.test.mjs'))
  .sort()
  .map((file) => path.join('test', file));
const onlyHost = process.argv.includes('--host-only');
const files = allFiles.filter((file) => onlyHost === hostOnly.has(path.basename(file)));
if (!files.length) throw new Error('no test files selected');

const child = spawn(process.execPath, ['--test', ...files], { cwd: root, stdio: 'inherit' });
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
