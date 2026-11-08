import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { scryptSync } from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs/promises';
import { MAX_BYTES, MAX_FILE_BYTES } from '../scripts/intake.mjs';
import { mountWriter, rateLimitKey, verifyPassword } from '../writer.mjs';

test('rate limiting trusts X-Real-IP only from the local reverse proxy', () => {
  const request = (remoteAddress, forwarded) => ({ socket: { remoteAddress }, headers: forwarded === undefined ? {} : { 'x-real-ip': forwarded } });
  assert.equal(rateLimitKey(request('127.0.0.1', '198.51.100.7')), '198.51.100.7');
  assert.equal(rateLimitKey(request('::ffff:172.18.0.1', '2001:db8::1')), '2001:db8::1');
  assert.equal(rateLimitKey(request('192.0.2.44', '198.51.100.7')), '192.0.2.44');
  assert.equal(rateLimitKey(request('192.0.2.44', 'not-an-ip')), '192.0.2.44');
  assert.equal(rateLimitKey(request('192.0.2.44')), '192.0.2.44');
});

test('writer limits file uploads to 50 MiB, text and URLs to 8 MiB, contributions to 128 KiB', async () => {
  const old = process.env.AIPHARM_WRITER_PASSWORD_HASH;
  process.env.AIPHARM_WRITER_PASSWORD_HASH = `salt:${scryptSync('test-owner', 'salt', 64).toString('hex')}`;
  const sizes = [];
  const app = express();
  mountWriter(app, async input => {
    sizes.push(input.file ? (await fs.stat(input.file)).size : Buffer.byteLength(input.text || input.url));
    return { slug: 'draft', shared: false };
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const headers = { 'content-type': 'application/octet-stream', authorization: `Basic ${Buffer.from('owner:test-owner').toString('base64')}` };
  const send = (kind, size) => new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: `/writer-api/intake?kind=${kind}&filename=guide.pdf&noPatientData=true`, method: 'POST', headers: { ...headers, 'content-length': size } }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => { req.destroy(); resolve({ status: res.statusCode, body }); });
    });
    req.on('error', reject);
    let remaining = size;
    const block = Buffer.alloc(64 * 1024, 65);
    const write = () => {
      while (remaining) {
        const part = block.subarray(0, Math.min(remaining, block.length));
        remaining -= part.length;
        if (!req.write(part)) { req.once('drain', write); return; }
      }
      req.end();
    };
    write();
  });
  try {
    assert.equal((await send('file', MAX_FILE_BYTES)).status, 200);
    assert.equal((await send('text', MAX_BYTES)).status, 200);
    assert.equal((await send('url', MAX_BYTES)).status, 200);
    for (const [kind, limit, message] of [['file', MAX_FILE_BYTES, '50 MB'], ['text', MAX_BYTES, '8 MB'], ['url', MAX_BYTES, '8 MB'], ['contribution', 128 * 1024, '128 KB']]) {
      const result = await send(kind, limit + 1);
      assert.equal(result.status, 413, kind);
      assert.ok(JSON.parse(result.body).error.includes(message), result.body);
    }
    assert.deepEqual(sizes, [MAX_FILE_BYTES, MAX_BYTES, MAX_BYTES]);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (old === undefined) delete process.env.AIPHARM_WRITER_PASSWORD_HASH;
    else process.env.AIPHARM_WRITER_PASSWORD_HASH = old;
  }
});

test('writer requires independent password, confirmation and stages only authenticated inputs', async () => {
  const old = process.env.AIPHARM_WRITER_PASSWORD_HASH;
  process.env.AIPHARM_WRITER_PASSWORD_HASH = `salt:${scryptSync('test-owner', 'salt', 64).toString('hex')}`;
  assert.equal(verifyPassword('wrong'), false);
  assert.equal(verifyPassword('test-owner'), true);
  assert.equal(verifyPassword('x'.repeat(257)), false);
  assert.equal(verifyPassword('test-owner', 'not-a-valid-hash'), false);
  const calls = [];
  const app = express();
  mountWriter(app, async input => { calls.push(input); return { slug: 'draft', shared: false }; });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/writer-api/intake?kind=text`;
  const headers = { 'content-type': 'application/octet-stream', authorization: `Basic ${Buffer.from('owner:test-owner').toString('base64')}` };
  try {
    assert.equal((await fetch(url, { method: 'POST', body: 'source' })).status, 401);
    assert.equal((await fetch(url, { method: 'POST', headers: { ...headers, authorization: 'Basic !!!' }, body: 'source' })).status, 401);
    assert.equal((await fetch(url, { method: 'POST', headers: { ...headers, authorization: `Bearer ${headers.authorization.slice(6)}` }, body: 'source' })).status, 401);
    assert.equal((await fetch(url, { method: 'POST', headers, body: 'source' })).status, 400);
    assert.equal((await fetch(`${url}&noPatientData=true`, { method: 'POST', headers: { ...headers, origin: 'https://evil.test' }, body: 'source' })).status, 403);
    const res = await fetch(`${url}&noPatientData=true`, { method: 'POST', headers, body: 'source' });
    assert.equal(res.status, 200);
    assert.deepEqual(calls, [{ text: 'source' }]);
    const contribution = url.replace('kind=text', 'kind=contribution') + '&noPatientData=true';
    assert.equal((await fetch(contribution, { method: 'POST', headers, body: JSON.stringify({ text: 'Un outil de suivi mérite une nouvelle vérification.', kind: 'knowledge-gap', noPatientData: true, consent: false }) })).status, 400);
    assert.equal(calls.length, 1);
    const contributed = await fetch(contribution, { method: 'POST', headers, body: JSON.stringify({ text: 'Un outil de suivi mérite une nouvelle vérification.', kind: 'knowledge-gap', noPatientData: true, consent: true }) });
    assert.equal(contributed.status, 200);
    assert.match(calls[1].source, /^urn:aipharmagent:contribution:/);
    for (let i = 0; i < 10; i++) await fetch(url, { method: 'POST', headers: { 'x-real-ip': '192.0.2.10' }, body: 'source' });
    assert.equal((await fetch(url, { method: 'POST', headers: { 'x-real-ip': '192.0.2.10' }, body: 'source' })).status, 429);
    assert.equal((await fetch(`${url}&noPatientData=true`, { method: 'POST', headers: { ...headers, 'x-real-ip': '192.0.2.11' }, body: 'source' })).status, 200);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (old === undefined) delete process.env.AIPHARM_WRITER_PASSWORD_HASH;
    else process.env.AIPHARM_WRITER_PASSWORD_HASH = old;
  }
});
