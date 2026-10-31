import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALLOWED_FILES, buildDriftReport, collectFileManifest } from './drift.mjs';

function observation(overrides = {}) {
  return {
    status: 'ok',
    observedAt: '2026-10-31T03:00:00.000Z',
    app: {
      version: '1.1',
      build: '1000',
      frameworkVersion: '^12.0',
      dependencies: [
        { name: 'laravel/framework', constraint: '^12.0' },
        { name: 'php', constraint: '^8.3' },
      ],
    },
    git: { status: 'present', commit: '38d3520' },
    ...overrides,
  };
}

function manifest(hash = 'a'.repeat(64)) {
  return ALLOWED_FILES.map(file => ({ path: file, present: true, sha256: hash, bytes: 10 }));
}

test('instance identik dilaporkan MATCH dengan catatan migrasi belum diperiksa', () => {
  const report = buildDriftReport({
    baselineId: 'celms-local',
    targetId: 'celms-staging',
    baseline: observation(),
    target: observation(),
    baselineFiles: manifest(),
    targetFiles: manifest(),
  });

  assert.equal(report.verdict, 'MATCH');
  const migrations = report.dimensions.find(item => item.id === 'migrations');
  assert.equal(migrations.verdict, 'UNKNOWN');
  assert.equal(migrations.advisory, true);
});

test('versi, build, atau commit berbeda dilaporkan DRIFT', () => {
  const versionDrift = buildDriftReport({
    baselineId: 'a', targetId: 'b',
    baseline: observation(), target: observation({ app: { ...observation().app, version: '1.2' } }),
    baselineFiles: manifest(), targetFiles: manifest(),
  });
  assert.equal(versionDrift.verdict, 'DRIFT');
  assert.equal(versionDrift.dimensions.find(item => item.id === 'version').verdict, 'DRIFT');

  const commitDrift = buildDriftReport({
    baselineId: 'a', targetId: 'b',
    baseline: observation(), target: observation({ git: { status: 'present', commit: 'deadbee' } }),
    baselineFiles: manifest(), targetFiles: manifest(),
  });
  assert.equal(commitDrift.dimensions.find(item => item.id === 'commit').verdict, 'DRIFT');
});

test('instance mati atau tanpa observasi menjadi UNREACHABLE, bukan MATCH', () => {
  const missing = buildDriftReport({ baselineId: 'a', targetId: 'b', baseline: null, target: observation() });
  assert.equal(missing.verdict, 'UNREACHABLE');

  const down = buildDriftReport({
    baselineId: 'a', targetId: 'b',
    baseline: observation({ status: 'missing' }), target: observation(),
  });
  assert.equal(down.verdict, 'UNREACHABLE');
});

test('berkas berbeda menghasilkan DRIFT, berkas hilang menghasilkan UNKNOWN', () => {
  const drifted = buildDriftReport({
    baselineId: 'a', targetId: 'b',
    baseline: observation(), target: observation(),
    baselineFiles: manifest('a'.repeat(64)), targetFiles: manifest('b'.repeat(64)),
  });
  assert.equal(drifted.verdict, 'DRIFT');
  assert.equal(drifted.files[0].verdict, 'DRIFT');

  const targetMissing = manifest().map(item => item.path === 'composer.lock' ? { ...item, present: false, sha256: null } : item);
  const unknown = buildDriftReport({
    baselineId: 'a', targetId: 'b',
    baseline: observation(), target: observation(),
    baselineFiles: manifest(), targetFiles: targetMissing,
  });
  assert.equal(unknown.verdict, 'UNKNOWN');
});

test('collectFileManifest membaca hash nyata dan menolak path di luar daftar', async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'celms-drift-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'config'), { recursive: true });
  writeFileSync(path.join(dir, 'composer.json'), '{"name":"x"}');
  writeFileSync(path.join(dir, 'config/version.php'), "<?php return ['app' => '1.1'];");

  const files = await collectFileManifest(dir, ['composer.json', 'config/version.php', '../secret.txt', 'app/Models/User.php']);
  const composer = files.find(item => item.path === 'composer.json');
  assert.equal(composer.present, true);
  assert.match(composer.sha256, /^[a-f0-9]{64}$/);
  assert.equal(composer.bytes, 12);

  const traversal = files.find(item => item.path === '../secret.txt');
  assert.equal(traversal.present, false);
  assert.match(traversal.reason, /di luar daftar/);

  const disallowed = files.find(item => item.path === 'app/Models/User.php');
  assert.equal(disallowed.present, false);
});
