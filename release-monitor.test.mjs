import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { writeFileSync as writeFile } from 'node:fs';
import {
  buildReleaseReport,
  fileCpanelEvidenceProvider,
  compareDeployments,
  fileFingerprint,
  fingerprintDigest,
  latestApprovedRelease,
  liveDeployment,
  localDeployment,
  parseVersionMarker,
  readManifest,
  releaseState,
} from './release-monitor.mjs';

const VERSION_PHP = `<?php
return [
    'app' => env('APP_VERSION', '1.1'),
    'build' => env('APP_BUILD', '1000'),
    'release_date' => env('APP_RELEASE_DATE', '2026-09-14'),
];
`;

function workspace() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'celms-release-'));
  const releases = path.join(root, 'releases');
  const project = path.join(root, 'project');
  mkdirSync(releases, { recursive: true });
  mkdirSync(path.join(project, 'config'), { recursive: true });
  writeFileSync(path.join(project, 'config/version.php'), VERSION_PHP);
  writeFileSync(path.join(project, 'composer.json'), '{"name":"celms/app"}\n');
  return { root, releases, project, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

function writeRelease(releases, id, manifest, files = {}) {
  const dir = path.join(releases, id);
  mkdirSync(path.join(dir, 'application/config'), { recursive: true });
  writeFileSync(path.join(dir, 'application/config/version.php'), VERSION_PHP);
  writeFileSync(path.join(dir, 'application/composer.json'), '{"name":"celms/app"}\n');
  if (manifest) writeFileSync(path.join(dir, 'release-manifest.json'), JSON.stringify(manifest, null, 2));
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
  return dir;
}

const sha = text => createHash('sha256').update(text).digest('hex');

function goodManifest(overrides = {}) {
  return {
    schema: 1,
    release_id: '20261020-173849',
    version: '1.1',
    build: '1000',
    release_date: '2026-09-14',
    commit: '38d3520',
    approved: true,
    approved_at: '2026-10-31T10:00:00.000Z',
    approved_by: 'founder',
    artifact: { name: 'celms-cpanel-install-20261020.zip', bytes: 39916623, sha256: sha('zip') },
    files: [
      { path: 'config/version.php', sha256: sha(VERSION_PHP), bytes: VERSION_PHP.length },
      { path: 'composer.json', sha256: sha('{"name":"celms/app"}\n'), bytes: 20 },
    ],
    ...overrides,
  };
}

test('manifest hilang menjadi missing, bukan approved palsu', async () => {
  const ws = workspace();
  try {
    writeRelease(ws.releases, '20261020-173849', null);
    const manifest = await readManifest(path.join(ws.releases, '20261020-173849'));
    assert.equal(manifest.status, 'missing');
    assert.equal(manifest.manifest, null);
    const approved = await latestApprovedRelease(ws.releases);
    assert.equal(approved.status, 'unknown');
    assert.match(approved.detail, /belum ada manifest/i);
  } finally { ws.cleanup(); }
});

test('manifest dengan field rahasia ditolak', async () => {
  const ws = workspace();
  try {
    const dir = writeRelease(ws.releases, 'r-secret', goodManifest({ deploy_token: 'abc' }));
    const manifest = await readManifest(dir);
    assert.equal(manifest.status, 'invalid');
    assert.match(manifest.reason, /rahasia/i);
  } finally { ws.cleanup(); }
});

test('manifest tanpa approved tidak menghasilkan rilis approved', async () => {
  const ws = workspace();
  try {
    writeRelease(ws.releases, 'r-draft', goodManifest({ approved: false }));
    const approved = await latestApprovedRelease(ws.releases);
    assert.equal(approved.status, 'unknown');
    assert.match(approved.detail, /approved/i);
  } finally { ws.cleanup(); }
});

test('rilis approved terbaru dipilih berdasarkan approved_at', async () => {
  const ws = workspace();
  try {
    writeRelease(ws.releases, 'rel-1', goodManifest({ release_id: 'rel-1', approved_at: '2026-10-01T00:00:00.000Z' }));
    writeRelease(ws.releases, 'rel-2', goodManifest({ release_id: 'rel-2', approved_at: '2026-10-20T00:00:00.000Z' }));
    const approved = await latestApprovedRelease(ws.releases);
    assert.equal(approved.status, 'present');
    assert.equal(approved.release.releaseId, 'rel-2');
  } finally { ws.cleanup(); }
});

test('parseVersionMarker membaca default tanpa mengeksekusi PHP', () => {
  const marker = parseVersionMarker(VERSION_PHP);
  assert.equal(marker.version, '1.1');
  assert.equal(marker.build, '1000');
  assert.equal(marker.releaseDate, '2026-09-14');
  assert.match(marker.source, /bukan bukti runtime/);
});

test('fileFingerprint menolak path di luar allowlist', async () => {
  const ws = workspace();
  try {
    const entries = await fileFingerprint(ws.project, ['config/version.php', '.env', '../escape.txt']);
    assert.equal(entries[0].present, true);
    assert.equal(entries[1].present, false);
    assert.match(entries[1].reason, /di luar daftar/i);
    assert.equal(entries[2].present, false);
  } finally { ws.cleanup(); }
});

test('live tanpa header versi tetap UNVERIFIED meski HTTP 200', async () => {
  const fake = async () => ({ ok: true, status: 200, headers: new Map(), body: null });
  const live = await liveDeployment('https://example.test/', fake);
  assert.equal(live.verified, false);
  assert.equal(live.version, null);
  assert.match(live.detail, /tidak membuktikan versi/i);
});

test('live dengan header versi menjadi verified', async () => {
  const headers = new Map([['x-celms-version', '1.1'], ['x-celms-build', '1000']]);
  const fake = async () => ({ ok: true, status: 200, headers, body: null });
  const live = await liveDeployment('https://example.test/', fake);
  assert.equal(live.verified, true);
  assert.equal(live.version, '1.1');
  assert.equal(live.build, '1000');
});

test('live unreachable bukan bukti hosting mati', async () => {
  const fake = async () => { throw Object.assign(new Error('boom'), { name: 'TimeoutError' }); };
  const live = await liveDeployment('https://example.test/', fake);
  assert.equal(live.status, 'unreachable');
  assert.match(live.detail, /Bukan bukti hosting mati/i);
});

test('perbandingan tanpa manifest approved selalu UNKNOWN', () => {
  const result = compareDeployments({ approved: null, local: { version: '1.1' }, live: { verified: true, version: '1.1' } });
  assert.equal(result.updateAvailable, 'UNKNOWN');
  assert.equal(result.mismatch, 'UNKNOWN');
});

test('perbandingan build lokal cocok, live tanpa header menjadi UNKNOWN drift', () => {
  const manifest = { releaseId: 'r-1', manifest: { version: '1.1', build: '1000', commit: '38d3520', files: [{ path: 'config/version.php', sha256: sha(VERSION_PHP) }] } };
  const local = { version: '1.1', build: '1000', git: { commit: '38d3520' }, fingerprintDigest: fingerprintDigest([{ path: 'config/version.php', sha256: sha(VERSION_PHP) }]) };
  const result = compareDeployments({ approved: manifest, local, live: { verified: false, status: 'present' } });
  assert.equal(result.drift, 'UNKNOWN');
  assert.equal(result.updateAvailable, 'MATCH');
  assert.match(result.detail, /UNVERIFIED/);
});

test('perbandingan build lokal berbeda menghasilkan DRIFT', () => {
  const manifest = { releaseId: 'r-1', manifest: { version: '1.1', build: '1000', commit: '38d3520', files: [] } };
  const local = { version: '1.2', build: '1001', git: { commit: 'abcdef1' }, fingerprintDigest: null };
  const result = compareDeployments({ approved: manifest, local, live: { verified: false } });
  assert.equal(result.updateAvailable, 'DRIFT');
  assert.equal(result.mismatch, 'DRIFT');
});

test('laporan lengkap: provider cPanel gagal menjadi blocked, bukan sukses', async () => {
  const ws = workspace();
  try {
    writeRelease(ws.releases, 'r-ok', goodManifest({ files: [{ path: 'config/version.php', sha256: sha(VERSION_PHP) }] }));
    const report = await buildReleaseReport({
      releasesRoot: ws.releases,
      projectRoot: ws.project,
      liveUrl: 'https://example.test/',
      fetcher: async () => ({ ok: true, status: 200, headers: new Map(), body: null }),
      cpanelProvider: async () => ({ status: 'error', detail: 'host tidak dapat di-resolve' }),
      now: new Date('2026-10-31T12:00:00.000Z'),
    });
    assert.equal(report.latestApproved.status, 'present');
    assert.equal(report.latestApproved.releaseId, 'r-ok');
    assert.equal(report.live.identity, 'UNVERIFIED');
    assert.equal(report.cpanel.status, 'blocked');
    assert.match(report.cpanel.detail, /tidak dapat di-resolve/);
    assert.equal(report.comparison.drift, 'UNKNOWN');
  } finally { ws.cleanup(); }
});

test('laporan tanpa provider cPanel menyatakan belum dikonfigurasi', async () => {
  const ws = workspace();
  try {
    const report = await buildReleaseReport({
      releasesRoot: ws.releases,
      projectRoot: ws.project,
      liveUrl: 'https://example.test/',
      fetcher: async () => { throw new Error('offline'); },
      now: new Date('2026-10-31T12:00:00.000Z'),
    });
    assert.equal(report.cpanel.status, 'blocked');
    assert.match(report.cpanel.detail, /belum dikonfigurasi/);
    assert.equal(report.live.status, 'unreachable');
  } finally { ws.cleanup(); }
});

test('kesegaran laporan berasal dari waktu, bukan nilai tertulis', () => {
  const fresh = releaseState({ checkedAt: '2026-10-31T12:00:00.000Z' }, new Date('2026-10-31T12:10:00.000Z'));
  const stale = releaseState({ checkedAt: '2026-10-31T12:00:00.000Z' }, new Date('2026-10-31T18:00:00.000Z'));
  const future = releaseState({ checkedAt: '2026-10-31T13:00:00.000Z' }, new Date('2026-10-31T12:00:00.000Z'));
  assert.equal(fresh, 'fresh');
  assert.equal(stale, 'stale');
  assert.equal(future, 'unknown');
});

test('cache laporan tidak memanggil provider berulang sebelum TTL', async () => {
  const ws = workspace();
  let calls = 0;
  try {
    writeRelease(ws.releases, 'r-cache', goodManifest());
    const cache = {};
    const args = {
      releasesRoot: ws.releases,
      projectRoot: ws.project,
      liveUrl: 'https://example.test/',
      fetcher: async () => { calls += 1; return { ok: true, status: 200, headers: new Map(), body: null }; },
      cache,
      now: new Date('2026-10-31T12:00:00.000Z'),
    };
    await buildReleaseReport(args);
    const second = await buildReleaseReport({ ...args, now: new Date('2026-10-31T12:00:30.000Z') });
    assert.equal(calls, 1);
    assert.equal(second.cached, true);
  } finally { ws.cleanup(); }
});

test('lokal membaca penanda versi nyata di disk', async () => {
  const ws = workspace();
  try {
    const local = await localDeployment(ws.project);
    assert.equal(local.version, '1.1');
    assert.equal(local.build, '1000');
    assert.equal(local.runtimeVerified, false);
    assert.ok(local.fingerprint.length >= 1);
  } finally { ws.cleanup(); }
});

test('observasi cPanel basi menjadi blocked, bukan present', async () => {
  const ws = workspace();
  try {
    const target = path.join(ws.root, 'cpanel.json');
    writeFile(target, JSON.stringify({ observedAt: '2026-10-31T00:00:00.000Z', source: 'manual', docroot: '/home/x/public', version: '1.1', build: '1000' }));
    const provider = fileCpanelEvidenceProvider(target, { maxAgeMinutes: 30, now: () => new Date('2026-10-31T12:00:00.000Z') });
    const result = await provider();
    assert.equal(result.status, 'blocked');
    assert.match(result.detail, /basi/i);
    assert.equal(result.evidence.fresh, false);
  } finally { ws.cleanup(); }
});

test('observasi cPanel segar menjadi present tanpa klaim verifikasi runtime', async () => {
  const ws = workspace();
  try {
    const target = path.join(ws.root, 'cpanel.json');
    writeFile(target, JSON.stringify({ observedAt: '2026-10-31T11:55:00.000Z', source: 'manual', docroot: '/home/x/public', version: '1.1', build: '1000' }));
    const provider = fileCpanelEvidenceProvider(target, { maxAgeMinutes: 30, now: () => new Date('2026-10-31T12:00:00.000Z') });
    const result = await provider();
    assert.equal(result.status, 'present');
    assert.equal(result.evidence.identityVerified, false);
  } finally { ws.cleanup(); }
});

test('observasi cPanel yang memuat rahasia ditolak', async () => {
  const ws = workspace();
  try {
    const target = path.join(ws.root, 'cpanel.json');
    writeFile(target, JSON.stringify({ observedAt: '2026-10-31T11:55:00.000Z', api_token: 'x' }));
    const provider = fileCpanelEvidenceProvider(target, { now: () => new Date('2026-10-31T12:00:00.000Z') });
    const result = await provider();
    assert.equal(result.status, 'blocked');
    assert.match(result.detail, /rahasia/i);
  } finally { ws.cleanup(); }
});

test('observasi cPanel tidak ada menjadi blocked dengan alasan jelas', async () => {
  const ws = workspace();
  try {
    const provider = fileCpanelEvidenceProvider(path.join(ws.root, 'missing.json'));
    const result = await provider();
    assert.equal(result.status, 'blocked');
    assert.match(result.detail, /belum ada observasi/i);
  } finally { ws.cleanup(); }
});

test('tanpa manifest approved: drift MATCH tetapi release mismatch tetap UNKNOWN', () => {
  const hash = sha(VERSION_PHP);
  const result = compareDeployments({
    approved: null,
    local: { fingerprint: [{ path: 'config/version.php', sha256: hash }] },
    live: { verified: false, status: 'present' },
    cpanel: { status: 'present', evidence: { files: [{ path: 'config/version.php', sha256: hash }] } },
  });
  assert.equal(result.drift, 'MATCH');
  // Hash identical does not prove the release identity, so mismatch must stay UNKNOWN.
  assert.equal(result.mismatch, 'UNKNOWN');
  assert.equal(result.releaseIdentity, 'UNVERIFIED');
  assert.equal(result.updateAvailable, 'UNKNOWN');
  assert.equal(result.dimensions.length, 1);
  assert.match(result.detail, /tanpa manifest approved/i);
});

test('tanpa manifest approved: berkas live berbeda menjadi DRIFT', () => {
  const result = compareDeployments({
    approved: null,
    local: { fingerprint: [{ path: 'composer.json', sha256: sha('local') }] },
    live: { verified: false },
    cpanel: { status: 'present', evidence: { files: [{ path: 'composer.json', sha256: sha('live') }] } },
  });
  assert.equal(result.drift, 'DRIFT');
  assert.equal(result.dimensions[0].verdict, 'DRIFT');
});

test('berkas live di luar allowlist diabaikan oleh provider', async () => {
  const ws = workspace();
  try {
    const target = path.join(ws.root, 'cpanel-files.json');
    writeFile(target, JSON.stringify({
      observedAt: '2026-10-31T11:55:00.000Z',
      source: 'manual',
      files: [
        { path: 'config/version.php', sha256: sha(VERSION_PHP) },
        { path: '.env', sha256: sha('secret') },
      ],
    }));
    const provider = fileCpanelEvidenceProvider(target, { now: () => new Date('2026-10-31T12:00:00.000Z') });
    const result = await provider();
    assert.equal(result.status, 'present');
    assert.equal(result.evidence.files.length, 1);
    assert.equal(result.evidence.files[0].path, 'config/version.php');
  } finally { ws.cleanup(); }
});
