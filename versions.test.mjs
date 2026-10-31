import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVersionDefaults, compareVersions, hostingVersion, mergeHostingObservation } from './versions.mjs';

test('cpanel source observation fills missing headers without claiming runtime verification', () => {
  const value = mergeHostingObservation({ version: null, httpStatus: 200, verified: false }, { url: 'https://perpus.smanegeri1nguntoronadi.sch.id/', version: '1.1', build: '1000', releaseDate: '2026-09-14', checkedAt: '2026-10-27T10:00:00Z' });
  assert.equal(value.version, '1.1');
  assert.equal(value.verified, false);
  assert.match(value.source, /cPanel/);
  assert.equal(value.httpStatus, 200);
});

test('extracts only declared source defaults without evaluating PHP', () => {
  assert.deepEqual(parseVersionDefaults("'app' => env('APP_VERSION', '1.1'), 'build' => env('APP_BUILD', '1000'), 'release_date' => env('APP_RELEASE_DATE', '2026-09-14')"), { version: '1.1', build: '1000', releaseDate: '2026-09-14', verified: false, source: 'config/version.php · default kode, bukan runtime' });
});

test('never claims synchronization when either version is unverified', () => {
  assert.equal(compareVersions({ version: '1.1', verified: false }, { version: '1.1', verified: true }).state, 'unknown');
  assert.equal(compareVersions({ version: '1.1', build: '2', verified: true }, { version: '1.1', build: '3', verified: true }).state, 'different');
  assert.equal(compareVersions({ version: '1.1', build: '2', verified: true }, { version: '1.1', build: '2', verified: true }).state, 'same');
});

test('online hosting without version headers remains unknown', async () => {
  const result = await hostingVersion(async () => new Response('', { status: 200 }));
  assert.equal(result.httpStatus, 200);
  assert.equal(result.verified, false);
  assert.equal(result.version, null);
});

test('reads explicit CELMS headers and fails safely on network error', async () => {
  const result = await hostingVersion(async () => new Response('', { headers: { 'x-celms-version': '1.2', 'x-celms-build': '1001' } }));
  assert.equal(result.version, '1.2');
  assert.equal(result.verified, true);
  assert.equal((await hostingVersion(async () => { throw new Error('network'); })).verified, false);
});
