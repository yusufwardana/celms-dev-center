import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createServer } from './server.mjs';

async function startServer(t, options = {}) {
  const server = createServer({ projectPath: 'D:/Project/celms-prod', ...options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function postJson(base, url, body, token) {
  return fetch(base + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Dev-Token': token },
    body: JSON.stringify(body),
  });
}

test('status exposes the active workspace and refuses unlisted server presets', async t => {
  const base = await startServer(t);
  const status = await (await fetch(base + '/api/status')).json();
  assert.equal(status.settings.projectRoot.replaceAll('\\', '/'), 'D:/Project/celms-prod');
  assert.deepEqual(Object.keys(status.settings.sources).sort(), ['composer', 'php', 'projectRoot']);
  assert.ok(Array.isArray(status.servers));
  const { token } = await (await fetch(base + '/api/session')).json();
  assert.equal((await postJson(base, '/api/servers/start', { preset: 'custom', port: 8123 }, token)).status, 400);
  assert.equal((await postJson(base, '/api/servers/start', { preset: 'artisan', port: 70000 }, token)).status, 400);
});

test('managed artisan server can start and stop, but never adopts foreign ports', async t => {
  const base = await startServer(t);
  const { token } = await (await fetch(base + '/api/session')).json();
  const occupied = net.createServer();
  await new Promise(resolve => occupied.listen(0, '127.0.0.1', resolve));
  const busyPort = occupied.address().port;
  try {
    const busy = await postJson(base, '/api/servers/start', { preset: 'artisan', host: '127.0.0.1', port: busyPort }, token);
    assert.equal(busy.status, 409);
    assert.match((await busy.json()).error, /proses asing/);
  } finally {
    await new Promise(resolve => occupied.close(resolve));
  }
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const startedResponse = await postJson(base, '/api/servers/start', { preset: 'artisan', host: '127.0.0.1', port }, token);
  assert.equal(startedResponse.status, 202);
  const servers = await (await fetch(base + '/api/servers')).json();
  assert.ok(servers.servers.some(item => item.port === port && item.preset === 'artisan'));
  const stopped = await postJson(base, '/api/servers/stop', { preset: 'artisan', host: '127.0.0.1', port }, token);
  assert.equal(stopped.status, 200);
  assert.equal((await (await fetch(base + '/api/servers')).json()).servers.length, 0);
});

test('stopping an unknown server never touches external processes', async t => {
  const base = await startServer(t);
  const { token } = await (await fetch(base + '/api/session')).json();
  const response = await postJson(base, '/api/servers/stop', { preset: 'artisan', host: '127.0.0.1', port: 59999 }, token);
  assert.equal(response.status, 404);
  assert.match((await response.json()).error, /tidak menyentuh proses asing/);
});
