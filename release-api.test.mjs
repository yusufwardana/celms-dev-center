import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from './server.mjs';

const VERSION_PHP = `<?php
return ['app' => env('APP_VERSION', '1.1'), 'build' => env('APP_BUILD', '1000'), 'release_date' => env('APP_RELEASE_DATE', '2026-09-14')];
`;

function sandbox() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'celms-release-api-'));
  const project = path.join(root, 'project');
  const releases = path.join(root, 'releases');
  const data = path.join(root, 'data');
  mkdirSync(path.join(project, 'config'), { recursive: true });
  mkdirSync(path.join(releases, 'rel-20261020'), { recursive: true });
  mkdirSync(data, { recursive: true });
  writeFileSync(path.join(project, 'composer.json'), '{"name":"celms/app"}\n');
  writeFileSync(path.join(project, 'config/version.php'), VERSION_PHP);
  return { root, project, releases, data, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

async function boot(sandboxInstance) {
  const previous = process.env.CELMS_RELEASES_PATH;
  process.env.CELMS_RELEASES_PATH = sandboxInstance.releases;
  const server = createServer({ projectPath: sandboxInstance.project, dataDirectory: sandboxInstance.data });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const close = async () => {
    await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.CELMS_RELEASES_PATH;
    else process.env.CELMS_RELEASES_PATH = previous;
  };
  return { origin, close };
}

test('endpoint release-monitor mengembalikan status UNVERIFIED tanpa manifest approved', async () => {
  const ws = sandbox();
  const { origin, close } = await boot(ws);
  try {
    const response = await fetch(`${origin}/api/release-monitor`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.latestApproved.status, 'unknown');
    assert.equal(body.latestApproved.releaseId, null);
    assert.equal(body.live.identity, 'UNVERIFIED');
    assert.equal(body.comparison.updateAvailable, 'UNKNOWN');
    assert.ok(body.checkedAt);
    assert.ok(body.freshness);
    assert.ok(body.cpanel);
  } finally { await close(); ws.cleanup(); }
});

test('endpoint menolak pemeriksaan paksa tanpa token sesi', async () => {
  const ws = sandbox();
  const { origin, close } = await boot(ws);
  try {
    const response = await fetch(`${origin}/api/release-monitor?force=1`);
    assert.equal(response.status, 403);
    const body = await response.json();
    assert.match(body.error, /token sesi/i);
  } finally { await close(); ws.cleanup(); }
});

test('endpoint menolak permintaan lintas origin', async () => {
  const ws = sandbox();
  const { origin, close } = await boot(ws);
  try {
    const response = await fetch(`${origin}/api/release-monitor`, { headers: { Origin: 'https://evil.test' } });
    assert.equal(response.status, 403);
  } finally { await close(); ws.cleanup(); }
});

test('payload laporan tidak memuat nilai berbentuk rahasia', async () => {
  const ws = sandbox();
  const { origin, close } = await boot(ws);
  try {
    const body = await (await fetch(`${origin}/api/release-monitor`)).text();
    for (const word of ['password', 'secret', 'bearer ', 'api_key', 'private_key']) {
      assert.equal(body.toLowerCase().includes(word), false, `payload memuat "${word}"`);
    }
  } finally { await close(); ws.cleanup(); }
});
