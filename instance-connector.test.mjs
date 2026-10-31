import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { observeLocalInstance, probeTcp } from './instance-connector.mjs';

function fakeInstance(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'celms-instance-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'composer.json'), JSON.stringify({
    name: 'laravel/laravel',
    require: { php: '^8.3', 'laravel/framework': '^12.0' },
  }));
  writeFileSync(path.join(dir, 'artisan'), '#!/usr/bin/env php');
  writeFileSync(path.join(dir, '.env'), 'APP_KEY=base64:SUPER-SECRET-VALUE\nDB_PASSWORD=hunter2\n');
  mkdirSync(path.join(dir, 'vendor'));
  writeFileSync(path.join(dir, 'vendor/autoload.php'), '<?php');
  mkdirSync(path.join(dir, 'config'));
  writeFileSync(path.join(dir, 'config/version.php'), "<?php return ['app' => env('APP_VERSION', '1.1'), 'build' => env('APP_BUILD', '1000'), 'release_date' => env('APP_RELEASE_DATE', '2026-09-14')];");
  mkdirSync(path.join(dir, 'storage/logs'), { recursive: true });
  writeFileSync(path.join(dir, 'storage/logs/laravel.log'), 'x'.repeat(64));
  return dir;
}

test('observasi lokal membaca metadata nyata tanpa membocorkan rahasia', async t => {
  const dir = fakeInstance(t);
  const observation = await observeLocalInstance(dir);

  assert.equal(observation.status, 'ok');
  assert.equal(observation.app.version, '1.1');
  assert.equal(observation.app.build, '1000');
  assert.equal(observation.app.framework, 'Laravel');
  assert.equal(observation.app.frameworkVersion, '^12.0');
  assert.equal(observation.logs.status, 'present');
  assert.equal(observation.logs.latestFile, 'laravel.log');
  assert.equal(observation.logs.latestBytes, 64);

  const serialized = JSON.stringify(observation);
  assert.ok(!serialized.includes('SUPER-SECRET-VALUE'));
  assert.ok(!serialized.includes('hunter2'));
  assert.match(observation.checks.find(item => item.id === 'env').detail, /isi tidak dibaca/);
});

test('folder tidak ada dilaporkan missing, bukan sukses palsu', async () => {
  const observation = await observeLocalInstance('C:/tidak-ada/celms-instance-xyz');
  assert.equal(observation.status, 'missing');
  assert.equal(observation.app, null);
  assert.equal(observation.checks[0].status, 'missing');
});

test('folder tanpa composer.json ditandai missing pada pemeriksaan kritis', async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'celms-empty-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const observation = await observeLocalInstance(dir);
  assert.equal(observation.status, 'missing');
  assert.equal(observation.checks.find(item => item.id === 'composer').status, 'missing');
});

test('database tanpa deklarasi non-rahasia tetap unknown', async t => {
  const dir = fakeInstance(t);
  const observation = await observeLocalInstance(dir);
  assert.equal(observation.database.status, 'unknown');
  assert.match(observation.database.detail, /tidak membaca kredensial/);
});

test('probeTcp melaporkan port tertutup sebagai tidak terjangkau', async () => {
  const result = await probeTcp('127.0.0.1', 1);
  assert.equal(result.reachable, false);
  assert.ok(result.reason);
});

test('git tidak tersedia atau bukan repo tidak diklaim present', async t => {
  const dir = fakeInstance(t);
  const observation = await observeLocalInstance(dir);
  assert.notEqual(observation.git.status, 'present');
  assert.equal(observation.git.repository, false);
});
