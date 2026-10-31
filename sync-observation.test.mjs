import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { computeSyncState, normalizeSyncObservation, probeSnapshot } from './sync-observation.mjs';

test('sync observation requires safe metadata and never carries secrets', () => {
  const value = normalizeSyncObservation({
    targetId: 'perpus-production',
    source: 'hermes-browser',
    observedAt: '2026-10-30T12:00:00Z',
    codeSnapshot: { name: 'celms-sync-20261030.tar.gz', bytes: 4280000, mode: '0600' },
    databaseExport: { name: 'sma1nguntoronadi_celms.sql.gz', tables: 49 },
    localClone: { workspace: 'D:/Project/celms-prod', database: 'celms_prod_local' },
  }, { now: new Date('2026-10-31T20:00:00Z') });
  assert.equal(value.state, 'stale');
  assert.equal(value.ageHours, 32);
  assert.equal(value.evidenceLevel, 'snapshot');
  assert.equal(value.targetId, 'perpus-production');
});

test('sync observation rejects secret-bearing or underspecified payloads', () => {
  assert.throws(() => normalizeSyncObservation({}), /targetId/);
  assert.throws(() => normalizeSyncObservation({
    targetId: 'perpus-production',
    source: 'hermes-browser',
    observedAt: 'not-a-date',
  }), /observedAt/);
  assert.throws(() => normalizeSyncObservation({
    targetId: 'perpus-production',
    source: 'hermes-browser',
    observedAt: '2026-10-30T12:00:00Z',
    codeSnapshot: { name: 'x.tar.gz', appKey: 'base64:secret' },
  }), /rahasia/);
});

test('state datang dari waktu observasi, bukan nilai yang ditulis tangan', () => {
  assert.equal(computeSyncState('2026-10-31T09:00:00Z', new Date('2026-10-31T10:00:00Z')), 'fresh');
  assert.equal(computeSyncState('2026-10-30T09:00:00Z', new Date('2026-10-31T10:00:00Z')), 'stale');
  assert.equal(computeSyncState('2026-11-01T00:00:00Z', new Date('2026-10-31T10:00:00Z')), 'unknown');
  assert.equal(computeSyncState('bukan-tanggal', new Date('2026-10-31T10:00:00Z')), 'unknown');
});

test('probeSnapshot membaca ukuran dan checksum nyata dari disk', t => {
  const dir = mkdtempSync(path.join(process.env.TMPDIR || process.env.TEMP, 'celms-snapshot-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'snapshot.tar.gz');
  writeFileSync(file, 'isi-snapshot');

  const result = probeSnapshot(file);
  assert.equal(result.present, true);
  assert.equal(result.bytes, 12);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  assert.equal(result.sha256, createHash('sha256').update('isi-snapshot').digest('hex'));
});

test('probeSnapshot tidak mengarang status saat file tidak ada', () => {
  const missing = probeSnapshot('C:/tidak-ada/celms-sync-99999999.tar.gz');
  assert.equal(missing.present, false);
  assert.equal(missing.bytes, null);
  assert.match(missing.reason, /tidak ditemukan/);
  assert.equal(probeSnapshot('').present, false);
});

test('filter rahasia menembus objek bersarang', () => {
  assert.throws(() => normalizeSyncObservation({
    targetId: 'perpus-production',
    source: 'manual',
    observedAt: '2026-10-30T12:00:00Z',
    codeSnapshot: { nested: { deeper: { api_key: 'x' } } },
  }), /rahasia/);
});
