import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from './server.mjs';

async function harness(t, options = {}) {
  const dataDirectory = mkdtempSync(path.join(os.tmpdir(), 'celms-instances-api-'));
  t.after(() => rmSync(dataDirectory, { recursive: true, force: true }));
  const server = createServer({ projectPath: 'D:/Project/celms-prod', dataDirectory, ...options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { token } = await (await fetch(`${base}/api/session`)).json();
  return { base, token, dataDirectory };
}

const post = (base, url, body, token) => fetch(base + url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Dev-Token': token },
  body: JSON.stringify(body ?? {}),
});

test('instance lokal terdaftar otomatis dan belum diklaim sehat', async t => {
  const { base } = await harness(t);
  const payload = await (await fetch(`${base}/api/instances`)).json();

  assert.equal(payload.instances.length, 1);
  const [local] = payload.instances;
  assert.equal(local.instance_id, 'celms-local');
  assert.equal(local.observation_status, 'unknown');
  assert.equal(local.connection_status, 'unknown');
  assert.equal(local.observation_freshness, 'unknown');
  assert.equal(payload.connectors['https-health'], 'belum diimplementasikan');
});

test('observasi lokal mengembalikan bukti nyata dan mencatat waktu', async t => {
  const { base, token } = await harness(t);
  const response = await post(base, '/api/instances/celms-local/observe', {}, token);
  assert.equal(response.status, 200);

  const body = await response.json();
  assert.equal(body.observation.status, 'ok');
  assert.equal(body.observation.app.version, '1.1');
  assert.ok(body.observation.checks.some(item => item.id === 'git'));
  assert.equal(body.instance.observation_status, 'ok');
  assert.ok(body.instance.last_observed_at);

  const listed = await (await fetch(`${base}/api/instances`)).json();
  assert.equal(listed.instances[0].observation_status, 'ok');
  assert.ok(!JSON.stringify(listed).includes('password'));
});

test('mutasi instance butuh token sesi', async t => {
  const { base } = await harness(t);
  const response = await post(base, '/api/instances/celms-local/observe', {}, 'salah');
  assert.equal(response.status, 403);

  const created = await fetch(base + '/api/instances', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ instance_id: 'x-instance', instance_name: 'X', environment: 'local', access_method: 'filesystem', root_path: 'D:/tmp' }),
  });
  assert.equal(created.status, 403);
});

test('instance live hanya boleh HTTPS dan tidak mendapat observasi sintetis', async t => {
  const { base, token } = await harness(t);
  const rejected = await post(base, '/api/instances', {
    instance_id: 'live-http',
    instance_name: 'Live HTTP',
    environment: 'production',
    access_method: 'https-health',
    base_url: 'http://perpus.example.test',
  }, token);
  assert.equal(rejected.status, 400);

  const created = await post(base, '/api/instances', {
    instance_id: 'live-https',
    instance_name: 'Live HTTPS',
    environment: 'production',
    access_method: 'https-health',
    base_url: 'https://perpus.example.test',
  }, token);
  assert.equal(created.status, 201);

  const observe = await post(base, '/api/instances/live-https/observe', {}, token);
  assert.equal(observe.status, 409);
  assert.match((await observe.json()).error, /belum diimplementasikan/);
});

test('drift membandingkan dua instance filesystem dengan bukti nyata', async t => {
  const { base, token } = await harness(t);
  const copy = mkdtempSync(path.join(os.tmpdir(), 'celms-drift-copy-'));
  t.after(() => rmSync(copy, { recursive: true, force: true }));

  writeFileSync(path.join(copy, 'composer.json'), JSON.stringify({ name: 'laravel/laravel', require: { php: '^8.3', 'laravel/framework': '^12.0' } }));
  writeFileSync(path.join(copy, 'artisan'), '#!/usr/bin/env php');
  mkdirSync(path.join(copy, 'config'));
  writeFileSync(path.join(copy, 'config/version.php'), "<?php return ['app' => env('APP_VERSION', '1.1'), 'build' => env('APP_BUILD', '1000'), 'release_date' => env('APP_RELEASE_DATE', '2026-09-14')];");

  const created = await post(base, '/api/instances', {
    instance_id: 'celms-copy',
    instance_name: 'CELMS Copy',
    environment: 'staging',
    access_method: 'filesystem',
    root_path: copy,
  }, token);
  assert.equal(created.status, 201);

  const response = await post(base, '/api/instances/celms-copy/drift', { baseline_id: 'celms-local' }, token);
  assert.equal(response.status, 200);

  const report = await response.json();
  assert.equal(report.verdict, 'DRIFT');
  assert.equal(report.baselineId, 'celms-local');
  assert.equal(report.targetId, 'celms-copy');
  assert.ok(report.dimensions.some(item => item.id === 'commit'));
  assert.ok(Array.isArray(report.files) && report.files.length > 0);
  assert.ok(!JSON.stringify(report).includes('.env'));

  const sameInstance = await post(base, '/api/instances/celms-copy/drift', { baseline_id: 'celms-copy' }, token);
  assert.equal(sameInstance.status, 400);
});

test('instance dapat diperbarui dan dihapus', async t => {
  const { base, token } = await harness(t);
  await post(base, '/api/instances', {
    instance_id: 'staging-satu',
    instance_name: 'Staging',
    environment: 'staging',
    access_method: 'filesystem',
    root_path: 'D:/Project/celms-prod',
  }, token);

  const patched = await fetch(`${base}/api/instances/staging-satu`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Dev-Token': token },
    body: JSON.stringify({ enabled: false }),
  });
  assert.equal(patched.status, 200);
  assert.equal((await patched.json()).enabled, false);

  const blocked = await post(base, '/api/instances/staging-satu/observe', {}, token);
  assert.equal(blocked.status, 409);

  const deleted = await fetch(`${base}/api/instances/staging-satu`, { method: 'DELETE', headers: { 'X-Dev-Token': token } });
  assert.equal(deleted.status, 200);

  const missing = await post(base, '/api/instances/staging-satu/observe', {}, token);
  assert.equal(missing.status, 404);
});
