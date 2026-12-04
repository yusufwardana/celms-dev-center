import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createServer } from './server.mjs';
import { isAllowedSnapshotPath, normalizeSyncObservation, probeSnapshot } from './sync-observation.mjs';

const projectPath = 'D:/Project/celms-prod';
const envPath = path.join(projectPath, '.env');

function projectSecret(name) {
  if (!existsSync(envPath)) return null;
  const line = readFileSync(envPath, 'utf8').split(/\r?\n/).find(entry => entry.startsWith(`${name}=`));
  const value = line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, '');
  return value && value.length >= 6 ? value : null;
}

const APP_KEY = projectSecret('APP_KEY');

// Fixture observasi ditulis ke temp dir supaya endpoint GET /api/sync-observation
// bisa diuji tanpa menyentuh berkas asli di repo.
function fixture(t, contents) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'celms-observation-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sync-observation.json');
  if (contents !== null) writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
  return file;
}

async function harness(t, options = {}) {
  const dataDirectory = mkdtempSync(path.join(os.tmpdir(), 'celms-observability-'));
  t.after(() => rmSync(dataDirectory, { recursive: true, force: true }));
  const server = createServer({ projectPath, dataDirectory, ...options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { token } = await (await fetch(`${base}/api/session`)).json();
  return { base, token, dataDirectory };
}

const observation = (overrides = {}) => ({
  targetId: 'perpus-production',
  source: 'manual',
  observedAt: '2026-10-30T19:34:00+07:00',
  codeSnapshot: { name: 'celms-sync-20261030.tar.gz', path: 'C:/Users/none/celms-sync-20261030.tar.gz' },
  databaseExport: { status: 'belum diminta ulang' },
  localClone: { workspace: 'D:/Project/celms-prod', database: 'celms_prod_local' },
  notes: 'catatan biasa',
  ...overrides,
});

// ---------------------------------------------------------------- inventaris

test('inventaris GET read-only terjawab dan tidak butuh token', async t => {
  const { base } = await harness(t);
  const routes = [
    '/api/session', '/api/status', '/api/jobs', '/api/audit', '/api/servers',
    '/api/instances', '/api/release-refresh', '/api/sync-observation',
  ];
  for (const route of routes) {
    const response = await fetch(base + route);
    assert.ok([200, 503].includes(response.status), `${route} menjawab ${response.status}`);
    assert.match(response.headers.get('content-type') || '', /application\/json/);
  }
});

test('GET /api/versions menjawab bentuk laporan versi tanpa runtime klaim', async t => {
  const { base } = await harness(t);
  const response = await fetch(base + '/api/versions');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(Object.hasOwn(body, 'local') && Object.hasOwn(body, 'hosting') && Object.hasOwn(body, 'comparison'));
  assert.equal(body.local.verified, false);
  assert.ok(['fresh', 'unknown', 'same', 'different'].includes(body.comparison.state));
});

test('tidak ada endpoint GET /api/hosting; versi hosting dilayani /api/versions', async t => {
  const { base } = await harness(t);
  assert.equal((await fetch(base + '/api/hosting')).status, 404);
});

test('GET hanya mengizinkan rute yang terdaftar, sisanya 404', async t => {
  const { base } = await harness(t);
  for (const route of ['/api/secret', '/api/.env', '/api/sync-observation/../.env', '/api/admin', '/api']) {
    assert.equal((await fetch(base + route)).status, 404, route);
  }
});

// ------------------------------------------- observasi: berkas & JSON rusak

test('endpoint observasi menjawab 503 saat berkas observasi hilang', async t => {
  const file = fixture(t, null);
  const { base } = await harness(t, { observationPath: file });
  const response = await fetch(base + '/api/sync-observation');
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.match(body.error, /ENOENT|tidak dapat|gagal/i);
  assert.ok(!JSON.stringify(body).includes('.env'));
});

test('endpoint observasi menjawab 503 saat JSON rusak tanpa membocorkan isi berkas', async t => {
  const file = fixture(t, '{"targetId": "perpus-production", ');
  const { base } = await harness(t, { observationPath: file });
  const response = await fetch(base + '/api/sync-observation');
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.match(body.error, /JSON|Unexpected|position/i);
  assert.equal(body.codeSnapshot, undefined);
});

test('normalisasi menolak JSON rusak, array, dan nilai null/undefined', () => {
  assert.throws(() => normalizeSyncObservation(null), /objek/);
  assert.throws(() => normalizeSyncObservation('teks'), /objek/);
  assert.throws(() => normalizeSyncObservation([]), /objek/);
  // undefined memakai default parameter {}, jadi yang gagal adalah validasi wajib.
  assert.throws(() => normalizeSyncObservation(undefined), /targetId/);
  assert.throws(() => normalizeSyncObservation({ targetId: null, source: 'x', observedAt: '2026-10-30T12:00:00Z' }), /targetId/);
  assert.throws(() => normalizeSyncObservation({ targetId: 'a', source: undefined, observedAt: '2026-10-30T12:00:00Z' }), /source/);
  assert.throws(() => normalizeSyncObservation({ targetId: 'a', source: 'x', observedAt: null }), /observedAt/);
});

test('field opsional null tetap dinormalisasi aman, bukan dikarang', () => {
  const value = normalizeSyncObservation({
    targetId: 'perpus-production',
    source: 'manual',
    observedAt: '2026-10-30T12:00:00Z',
    codeSnapshot: null,
    databaseExport: undefined,
    localClone: null,
    notes: null,
  }, { now: new Date('2026-10-30T13:00:00Z') });
  assert.equal(value.codeSnapshot, undefined);
  assert.equal(value.databaseExport, undefined);
  assert.equal(value.localClone, undefined);
  assert.equal(value.notes, null);
  assert.equal(value.state, 'fresh');
});

test('notes bertipe salah ditolak, bukan dipaksa jadi string', () => {
  const base = { targetId: 'perpus-production', source: 'manual', observedAt: '2026-10-30T12:00:00Z' };
  assert.throws(() => normalizeSyncObservation({ ...base, notes: 42 }), /notes/);
  assert.throws(() => normalizeSyncObservation({ ...base, notes: { a: 1 } }), /notes/);
});

// ------------------------------------- observasi: path snapshot tidak ada

test('path snapshot yang tidak ada di disk tetap 200 dengan bukti kosong', async t => {
  const file = fixture(t, observation({ codeSnapshot: { name: 'celms-sync-20261030.tar.gz', path: 'C:/tidak-ada/celms-sync-20261030.tar.gz' } }));
  const { base } = await harness(t, { observationPath: file });
  const response = await fetch(base + '/api/sync-observation');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.codeSnapshot.present, false);
  assert.equal(body.codeSnapshot.bytes, null);
  assert.equal(body.codeSnapshot.sha256, null);
  assert.match(body.codeSnapshot.download, /tidak ditemukan/i);
});

test('path snapshot null/undefined tidak melempar dan tidak mengarang ukuran', async t => {
  for (const codeSnapshot of [{ name: 'x.tar.gz' }, { name: 'x.tar.gz', path: null }, null]) {
    const file = fixture(t, observation({ codeSnapshot }));
    const { base } = await harness(t, { observationPath: file });
    const response = await fetch(base + '/api/sync-observation');
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.codeSnapshot.present, false);
    assert.equal(body.codeSnapshot.bytes, null);
    assert.match(body.codeSnapshot.download, /tidak tercatat|tidak tersedia/i);
  }
});

// ------------------------------- observasi: selip field rahasia ke payload

test('payload observasi menolak field bernama password/token/app_key', async t => {
  const variants = [
    { codeSnapshot: { name: 'x.tar.gz', password: 'rahasia123' } },
    { codeSnapshot: { name: 'x.tar.gz', token: 'abc' } },
    { databaseExport: { status: 'ok', app_key: 'base64:private' } },
    { localClone: { workspace: 'D:/x', api_key: 'k' } },
    { codeSnapshot: { nested: { deeper: { APP_KEY: 'base64:v' } } } },
  ];
  for (const variant of variants) {
    const file = fixture(t, observation(variant));
    const { base } = await harness(t, { observationPath: file });
    const response = await fetch(base + '/api/sync-observation');
    assert.equal(response.status, 503, JSON.stringify(variant));
    const body = await response.json();
    assert.match(body.error, /rahasia/);
    assert.ok(!JSON.stringify(body).includes('rahasia123'));
    assert.ok(!JSON.stringify(body).includes('base64:private'));
  }
});

test('nilai yang tampak rahasia di notes ikut ditolak', async t => {
  const file = fixture(t, observation({ notes: 'APP_KEY=base64:supersecretvalue' }));
  const { base } = await harness(t, { observationPath: file });
  const response = await fetch(base + '/api/sync-observation');
  assert.equal(response.status, 503);
  assert.ok(!JSON.stringify(await response.json()).includes('supersecretvalue'));
});

test('field rahasia tidak bisa diselundupkan lewat query string', async t => {
  const file = fixture(t, observation());
  const { base } = await harness(t, { observationPath: file });
  const response = await fetch(base + '/api/sync-observation?token=x&app_key=y&path=../celms-prod/.env');
  assert.equal(response.status, 404);
});

// ------------------------------- kebocoran: .env, dump database, nilai rahasia

test('probeSnapshot menolak .env, dump, dan kunci privat lewat daftar path', () => {
  const refused = [
    'D:/Project/celms-prod/.env',
    'D:/Project/celms-prod/.env.tar.gz',
    'D:/Project/dump.sql',
    'D:/Project/celms.sqlite',
    'D:/Project/backup/priv.pem',
    'D:/Project/id_rsa',
    'D:/Project/storage/logs/laravel.log',
    'D:/Project/release-refresh-state.json',
    'literal-teks-tanpa-ekstensi',
    '',
    null,
    undefined,
  ];
  for (const candidate of refused) {
    assert.equal(isAllowedSnapshotPath(candidate).allowed, false, String(candidate));
    const probe = probeSnapshot(candidate);
    assert.equal(probe.present, false);
    assert.equal(probe.sha256, null);
  }
  assert.equal(isAllowedSnapshotPath('D:/Unduhan/snapshot.tar.gz').allowed, true);
  assert.equal(isAllowedSnapshotPath('C:\\Unduhan\\celms-sync.zip').allowed, true);
});

test('snapshot .env di disk tidak pernah menghasilkan checksum lewat endpoint', async t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'celms-env-probe-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'proj'));
  const fakeEnv = path.join(dir, 'proj', '.env');
  writeFileSync(fakeEnv, 'APP_KEY=base64:leakcanaryvalue123\nDB_PASSWORD=hunter2\n');
  writeFileSync(path.join(dir, 'proj', 'dump.sql'), 'INSERT INTO users VALUES (1);');

  assert.equal(probeSnapshot(fakeEnv).present, false);
  assert.equal(probeSnapshot(path.join(dir, 'proj', 'dump.sql')).present, false);

  for (const target of [fakeEnv, path.join(dir, 'proj', 'dump.sql')]) {
    const file = fixture(t, observation({ codeSnapshot: { name: 'x.tar.gz', path: target } }));
    const { base } = await harness(t, { observationPath: file });
    const raw = await (await fetch(base + '/api/sync-observation')).text();
    assert.ok(!raw.includes('leakcanaryvalue123'));
    assert.ok(!raw.includes('hunter2'));
    assert.ok(!/sha256":"[a-f0-9]{64}/.test(raw));
  }
});

test('tidak ada GET read-only yang membocorkan isi .env atau APP_KEY', async t => {
  const { base, token } = await harness(t);
  const routes = [
    '/api/status', '/api/jobs', '/api/audit', '/api/servers', '/api/instances',
    '/api/release-refresh', '/api/release-monitor', '/api/release-identity', '/api/sync-observation',
  ];
  const tokens = ['DB_PASSWORD', 'DB_USERNAME', 'APP_KEY', 'base64:'];
  if (APP_KEY) tokens.push(APP_KEY);
  for (const route of routes) {
    const response = await fetch(base + route, { headers: { 'X-Dev-Token': token } });
    const raw = await response.text();
    assert.ok(response.status < 500, `${route} status ${response.status}`);
    for (const needle of tokens) assert.ok(!raw.includes(needle), `${route} membocorkan ${needle}`);
  }
});

test('rute statis dan traversal ke .env selalu ditolak', async t => {
  const { base } = await harness(t);
  const attempts = [
    '/.env', '/%2eenv', '/../celms-prod/.env', '/..%2fcelms-prod%2f.env',
    '/public/../.env', '/api/../../celms-prod/.env', '/index.html/../../.env',
    '/dump.sql', '/storage/logs/laravel.log',
  ];
  for (const attempt of attempts) {
    const response = await fetch(base + attempt, { redirect: 'manual' });
    assert.ok([403, 400, 404].includes(response.status), `${attempt} menjawab ${response.status}`);
    const raw = await response.text();
    assert.ok(!raw.includes('DB_PASSWORD'));
    assert.ok(!raw.includes('APP_KEY='));
  }
});

test('aset publik hanya tiga berkas yang dikenal', async t => {
  const { base } = await harness(t);
  for (const [route, type] of [['/', 'text/html'], ['/app.css', 'text/css'], ['/app.js', 'text/javascript']]) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    assert.match(response.headers.get('content-type'), new RegExp(type));
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal((await fetch(base + '/history.json')).status, 404);
  assert.equal((await fetch(base + '/release-refresh-state.json')).status, 404);
});

test('header keamanan hadir di semua GET observasi', async t => {
  const { base } = await harness(t);
  for (const route of ['/api/session', '/api/status', '/api/instances']) {
    const response = await fetch(base + route);
    assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  }
});

test('host dan origin asing tetap ditolak pada rute observasi', async t => {
  const { base } = await harness(t);
  const port = new URL(base).port;
  // fetch membuang header Host, jadi pakai http.get mentah seperti klien asing.
  const foreignStatus = await new Promise((resolve, reject) => {
    http.get(`${base}/api/sync-observation`, { headers: { Host: `evil.example:${port}` } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(foreignStatus, 403);
  const crossSite = await fetch(`${base}/api/instances`, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(crossSite.status, 403);
});

test('observasi tidak menandai fresh bila waktu di masa depan', async t => {
  const future = new Date(Date.now() + 6 * 3600 * 1000).toISOString();
  const file = fixture(t, observation({ observedAt: future }));
  const { base } = await harness(t, { observationPath: file });
  const body = await (await fetch(base + '/api/sync-observation')).json();
  assert.equal(body.state, 'unknown');
  assert.equal(body.evidenceLevel, 'snapshot');
});
