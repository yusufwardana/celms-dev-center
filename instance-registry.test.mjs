import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InstanceRegistry } from './instance-registry.mjs';

function directory(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'celms-registry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const localInstance = {
  instance_id: 'celms-local',
  instance_name: 'CELMS Local Production',
  environment: 'local',
  access_method: 'filesystem',
  root_path: 'D:/Project/celms-prod',
};

test('registry menyimpan instance dan menolak duplikat', t => {
  const registry = new InstanceRegistry(directory(t));
  const created = registry.add(localInstance);

  assert.equal(created.observation_status, 'unknown');
  assert.equal(created.connection_status, 'unknown');
  assert.equal(created.enabled, true);
  assert.throws(() => registry.add(localInstance), /sudah terdaftar/);
});

test('registry menolak field rahasia dan URL tidak aman', t => {
  const registry = new InstanceRegistry(directory(t));

  assert.throws(() => registry.add({ ...localInstance, password: 'x' }), /rahasia/);
  assert.throws(() => registry.add({ ...localInstance, instance_id: 'live', base_url: 'http://example.test' }), /HTTPS/);
  assert.throws(() => registry.add({ ...localInstance, instance_id: 'tanpa-root', root_path: null }), /root_path/);
  assert.throws(() => registry.add({ ...localInstance, instance_id: 'Bad Id' }), /instance_id/);
});

test('observasi tercatat dan instance lama menjadi stale', t => {
  const registry = new InstanceRegistry(directory(t));
  registry.add(localInstance);

  registry.recordObservation('celms-local', {
    observedAt: '2026-10-30T10:00:00Z',
    status: 'ok',
    app: { version: '1.1' },
  });

  const saved = registry.get('celms-local');
  assert.equal(saved.observation_status, 'ok');
  assert.equal(saved.application_version, '1.1');

  const [summary] = registry.summary(new Date('2026-10-31T12:00:00Z')).instances;
  assert.equal(summary.observation_freshness, 'stale');
  assert.equal(summary.observation_age, 26);
  assert.equal(summary.observations.length, 1);
});

test('instance tanpa observasi tidak pernah dianggap sehat', t => {
  const registry = new InstanceRegistry(directory(t));
  registry.add(localInstance);
  const [summary] = registry.summary().instances;
  assert.equal(summary.observation_freshness, 'unknown');
  assert.equal(summary.observation_age, null);
  assert.equal(summary.connection_status, 'unknown');

  const { counts } = registry.summary();
  assert.equal(counts.total, 1);
  assert.equal(counts.ok, 0);
  assert.equal(counts.unknown, 1);
});

test('registry persisten setelah dibuka ulang dan mendukung hapus', t => {
  const dir = directory(t);
  const first = new InstanceRegistry(dir);
  first.add(localInstance);
  first.recordConnection('celms-local', { status: 'reachable' });

  const reopened = new InstanceRegistry(dir);
  assert.equal(reopened.get('celms-local').connection_status, 'reachable');

  reopened.remove('celms-local');
  assert.equal(reopened.get('celms-local'), null);
  assert.throws(() => reopened.remove('celms-local'), /tidak ditemukan/);
});

test('patch tidak boleh mengubah instance_id atau menambah rahasia', t => {
  const registry = new InstanceRegistry(directory(t));
  registry.add(localInstance);

  const updated = registry.update('celms-local', { instance_name: 'CELMS Lokal', enabled: false });
  assert.equal(updated.instance_name, 'CELMS Lokal');
  assert.equal(updated.enabled, false);
  assert.equal(updated.instance_id, 'celms-local');

  assert.throws(() => registry.update('celms-local', { api_key: 'x' }), /rahasia/);
});
