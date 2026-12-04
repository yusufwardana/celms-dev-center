import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { landingPackageRoutes } from './landing-package-api.mjs';

test('landing package API authorizes exports, reports jobs and serves only its own package files', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'landing-api-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'data'));
  const key = path.join(root, 'private.pem'); await writeFile(key, 'fixture-secret');
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const handle = landingPackageRoutes({ projectRoot: root, dataRoot: path.join(root, 'data'), privateKeyPath: key, authorized: req => req.headers['x-dev-token'] === 'test', run: async (executable, args, options) => {
    calls++;
    assert.equal(options.shell, false); assert.equal(options.cwd, root);
    assert.ok(args.includes('--key=' + key));
    const output = args.find(a => a.startsWith('--output=')).slice(9);
    await gate; await writeFile(output, 'fixture-zip');
    return { stdout: JSON.stringify({ createdAt: new Date().toISOString(), contents: 2, menus: 3, settings: 4, media: 1, bytes: 11 }) };
  } });
  const server = http.createServer((req, res) => handle(req, res, (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); }).catch(error => { res.writeHead(500); res.end(error.message); }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = headers => fetch(base + '/api/landing-package/build', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ description: 'Berita baru' }) });
  const denied = await post({}); assert.equal(denied.status, 403); await denied.json(); assert.equal(calls, 0);
  const started = await post({ 'X-Dev-Token': 'test' }); assert.equal(started.status, 202); await started.json();
  const duplicate = await post({ 'X-Dev-Token': 'test' }); assert.equal(duplicate.status, 409); await duplicate.json();
  release();
  let status;
  for (let i = 0; i < 100; i++) {
    status = await (await fetch(base + '/api/landing-package')).json();
    if (!status.job.running) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(status.job.error, null); assert.equal(status.packages.length, 1);
  assert.equal(status.packages[0].status, 'built_not_imported');
  assert.ok(!JSON.stringify(status).includes('fixture-secret'));
  const download = await fetch(base + '/api/landing-package/download/' + status.packages[0].id);
  assert.equal(await download.text(), 'fixture-zip');
  const invalid = await fetch(base + '/api/landing-package/download/invalid'); assert.equal(invalid.status, 404); await invalid.json();
});
