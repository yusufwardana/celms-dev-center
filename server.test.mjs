import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer, redact, snapshot } from './server.mjs';

test('redacts sensitive assignments and authorization headers', () => {
  const value = redact('password=secret token: abc APP_KEY=base64:private Authorization: Bearer abc.def');
  for (const secret of ['secret', 'abc', 'private']) assert.ok(!value.includes(secret));
});

test('status uses real project files without requiring Laravel bootstrap', async () => {
  const value = await snapshot('D:/Project/celms-prod');
  assert.equal(value.name, 'CELMS');
  assert.ok(value.dependencies.some(item => item.name === 'laravel/framework'));
  assert.ok(value.checks.some(item => item.name === 'Artisan'));
});

test('HTTP server rejects foreign host and origin, arbitrary jobs and file paths', async t => {
  const server = createServer({ projectPath: 'D:/Project/celms-prod' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const foreignHostStatus = await new Promise((resolve, reject) => {
    http.get(base + '/api/session', { headers: { Host: 'evil.example' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(foreignHostStatus, 403);
  assert.equal((await fetch(base + '/api/session', { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await fetch(base + '/.env')).status, 404);
  assert.equal((await fetch(base + '/api/jobs', { method: 'POST', body: '{}' })).status, 403);
  const { token } = await (await fetch(base + '/api/session')).json();
  assert.equal((await fetch(base + '/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dev-Token': 'é'.repeat(64) }, body: '{}' })).status, 403);
  const headers = { 'Content-Type': 'application/json', 'X-Dev-Token': token };
  assert.equal((await fetch(base + '/api/jobs', { method: 'POST', headers, body: JSON.stringify({ action: 'rm -rf' }) })).status, 400);
  assert.equal((await fetch(base + '/api/jobs', { method: 'POST', headers, body: '{' })).status, 400);
  assert.equal((await fetch(base + '/api/jobs', { method: 'POST', headers, body: JSON.stringify({ action: 'tests' }) })).status, 409);
  const status = await (await fetch(base + '/api/status')).json();
  assert.equal(status.project.name, 'CELMS');
  assert.match((await fetch(base + '/api/session')).headers.get('content-security-policy'), /default-src 'self'/);
});
