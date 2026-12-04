import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVersionDefaults, compareVersions, hostingVersion, mergeHostingObservation, versionReport, hostingInstalledVersion } from './versions.mjs';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('version report follows finalized local release instead of stale code defaults', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'celms-version-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'config'), { recursive: true });
  await mkdir(path.join(root, 'storage/app'), { recursive: true });
  await writeFile(path.join(root, 'config/version.php'), "env('APP_VERSION', '1.1')");
  await writeFile(path.join(root, 'storage/app/installed-release.json'), JSON.stringify({ version: '1.1.2', build: 'release-hash' }));
  const report = await versionReport(root, async () => new Response('', { headers: { 'x-celms-version': '1.1.2', 'x-celms-build': 'release-hash' } }));
  assert.equal(report.local.version, '1.1.2');
  assert.equal(report.local.build, 'release-hash');
  assert.equal(report.comparison.state, 'same');
});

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

test('reads installed hosting identity without exposing cPanel credentials or trusting invalid responses', async () => {
  const config = { host: 'https://cpanel.example.test:2083', user: 'operator', token: 'private-token', appRoot: '/home/operator/app' };
  const identity = await hostingInstalledVersion(config, async (url, options) => {
    assert.equal(url.searchParams.get('file'), 'installed-release.json');
    assert.equal(url.searchParams.get('dir'), '/home/operator/app/storage/app');
    assert.equal(options.headers.Authorization, 'cpanel operator:private-token');
    return Response.json({ status: 1, data: { content: JSON.stringify({ version: '1.1.3', build: 'a'.repeat(64) }) } });
  });
  assert.equal(identity.version, '1.1.3');
  assert.equal(identity.verified, true);
  assert.ok(!JSON.stringify(identity).includes('private-token'));
  assert.equal(await hostingInstalledVersion(config, async () => Response.json({ status: 1, data: { content: '{bad' } })), null);
  assert.equal(await hostingInstalledVersion(config, async () => new Response('', { status: 403 })), null);
});

test('fresh installed hosting version takes precedence when HTTP does not report a version', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'celms-live-version-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'storage/app'), { recursive: true });
  await writeFile(path.join(root, 'storage/app/installed-release.json'), JSON.stringify({ version: '1.1.3', build: 'release-3' }));
  const report = await versionReport(root, async () => new Response(''), async () => ({ version: '1.1.3', build: 'release-3', verified: true, source: 'cPanel installed identity' }));
  assert.equal(report.hosting.version, '1.1.3');
  assert.equal(report.comparison.state, 'same');
});
