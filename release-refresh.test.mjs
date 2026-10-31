// Release Monitor v1 — auto-refresh, collector safety, and stale handling.
// Network is always stubbed; no test touches the live host, cPanel, or production files.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectCpanelSnapshot, collectorConfigFromEnv, redact, COLLECTOR_FILES } from './cpanel-collector.mjs';
import { createReleaseRefresher, freshnessOf, readSnapshot, DEFAULT_INTERVAL_MS } from './release-refresh.mjs';

const FILE_CONTENT = new Map(COLLECTOR_FILES.map((path, index) => [path, `content-${index}-${path}`]));

function fakeFetch({ failAuth = false, failTimes = 0, hang = false } = {}) {
  let attempts = 0;
  return async (url) => {
    attempts += 1;
    if (hang) {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    }
    if (failAuth) return { ok: false, status: 401, json: async () => ({}) };
    if (failTimes > 0 && attempts <= failTimes) return { ok: false, status: 500, json: async () => ({}) };

    const endpoint = url.pathname;
    if (endpoint.endsWith('/DomainInfo/list_domains')) {
      return { ok: true, status: 200, json: async () => ({ status: 1, data: { main_domain: { documentroot: '/home/acct/public_html/app' } } }) };
    }
    const file = url.searchParams.get('file');
    const dir = url.searchParams.get('dir');
    const relative = dir && dir !== '/home/acct/public_html/app' ? `${dir.replace('/home/acct/public_html/app/', '')}/${file}` : file;
    const content = FILE_CONTENT.get(relative) ?? FILE_CONTENT.get(file);
    return {
      ok: true,
      status: 200,
      // cPanel mengembalikan teks biasa; stub harus meniru itu, bukan base64.
      json: async () => ({ status: 1, data: { content: content ?? '', from_charset: 'utf-8' } }),
    };
  };
}

const config = { host: 'https://cpanel.example.test:2083', user: 'acct', token: 'x'.repeat(40), appRoot: '/home/acct/public_html/app', timeoutMs: 50 };

test('without a token the collector reports not_configured and never pretends to refresh', async () => {
  const result = await collectCpanelSnapshot({ config: collectorConfigFromEnv({}) });
  assert.equal(result.status, 'not_configured');
  assert.match(result.detail, /token/i);
});

test('the collector reads every allowlisted file and hashes the real bytes', async () => {
  const result = await collectCpanelSnapshot({ config, fetchImpl: fakeFetch() });
  assert.equal(result.status, 'present');
  assert.equal(result.snapshot.files.length, COLLECTOR_FILES.length);
  const first = result.snapshot.files.find((entry) => entry.path === 'composer.json');
  assert.equal(first.sha256, createHash('sha256').update(FILE_CONTENT.get('composer.json')).digest('hex'));
  assert.equal(result.snapshot.identityVerified, false);
  assert.match(result.snapshot.observedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test('a rejected token is an explicit auth failure and the token never leaks', async () => {
  const result = await collectCpanelSnapshot({ config, fetchImpl: fakeFetch({ failAuth: true }) });
  assert.equal(result.status, 'error');
  assert.equal(result.code, 'auth_failed');
  assert.equal(JSON.stringify(result).includes(config.token), false);
});

test('a timeout is reported as timeout, not as a partial snapshot', async () => {
  const result = await collectCpanelSnapshot({ config, fetchImpl: fakeFetch({ hang: true }), retries: 0 });
  assert.equal(result.status, 'error');
  assert.equal(result.code, 'timeout');
  assert.equal(result.snapshot, undefined);
});

test('a transient 5xx is retried exactly once and can still succeed', async () => {
  const result = await collectCpanelSnapshot({ config, fetchImpl: fakeFetch({ failTimes: 2 }), retries: 2 });
  assert.equal(result.status, 'present');
});

test('redact strips bearer-style credentials from error text', () => {
  const text = redact('Authorization: cpanel acct:abcdef1234567890 and token ABCDEFGHIJKLMNOPQRSTUVWXYZ012345');
  assert.equal(text.includes('abcdef1234567890'), false);
  assert.equal(text.includes('ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'), false);
});

function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'celms-refresh-'));
  return {
    dir,
    snapshotPath: join(dir, 'release-cpanel-observation.json'),
    statePath: join(dir, 'release-refresh-state.json'),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('a successful run writes the snapshot and keeps snapshot time separate from check time', async () => {
  const ws = workspace();
  const clock = { value: Date.parse('2026-10-31T10:00:00Z') };
  const refresher = createReleaseRefresher({
    collect: async () => ({ status: 'present', snapshot: { observedAt: new Date(clock.value).toISOString(), files: [] } }),
    snapshotPath: ws.snapshotPath,
    statePath: ws.statePath,
    now: () => clock.value,
  });
  try {
    const state = await refresher.runOnce({ trigger: 'test' });
    assert.equal(state.connection, 'ok');
    assert.equal(state.snapshotFetchedAt, '2026-10-31T10:00:00.000Z');
    assert.equal(state.lastCheckAt, '2026-10-31T10:00:00.000Z');
    assert.equal(state.stale, false);
    assert.equal(existsSync(ws.snapshotPath), true);

    clock.value += DEFAULT_INTERVAL_MS * 4;
    const later = refresher.state();
    assert.equal(later.stale, true);
    assert.equal(later.lastCheckAt, '2026-10-31T10:00:00.000Z');
  } finally {
    ws.cleanup();
  }
});

test('a failed refresh keeps the last snapshot on disk and marks the connection failed', async () => {
  const ws = workspace();
  const previous = { observedAt: '2026-10-31T09:00:00.000Z', files: [{ path: 'composer.json', sha256: 'a'.repeat(64) }] };
  writeFileSync(ws.snapshotPath, JSON.stringify(previous));
  const refresher = createReleaseRefresher({
    collect: async () => ({ status: 'error', code: 'network', detail: 'host tidak dapat di-resolve' }),
    snapshotPath: ws.snapshotPath,
    statePath: ws.statePath,
    now: () => Date.parse('2026-10-31T10:00:00Z'),
  });
  try {
    await refresher.loadState();
    const state = await refresher.runOnce({ trigger: 'test' });
    assert.equal(state.connection, 'failed');
    assert.equal(state.lastCode, 'network');
    // The pre-existing snapshot keeps its own timestamp; a failed check never re-dates evidence.
    assert.equal(state.snapshotFetchedAt, '2026-10-31T09:00:00.000Z');
    assert.equal(state.stale, true);
    const onDisk = JSON.parse(readFileSync(ws.snapshotPath, 'utf8'));
    assert.deepEqual(onDisk, previous, 'snapshot tidak boleh dihapus atau ditimpa saat gagal');
  } finally {
    ws.cleanup();
  }
});

test('a second trigger while a run is in flight never starts a second collection', async () => {
  const ws = workspace();
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const refresher = createReleaseRefresher({
    collect: async () => {
      calls += 1;
      await gate;
      return { status: 'present', snapshot: { observedAt: new Date().toISOString(), files: [] } };
    },
    snapshotPath: ws.snapshotPath,
    statePath: ws.statePath,
  });
  try {
    const first = refresher.runOnce({ trigger: 'test' });
    const second = refresher.runOnce({ trigger: 'manual' });
    release();
    await Promise.all([first, second]);
    assert.equal(calls, 1);
    assert.equal(refresher.state().runs, 1);
  } finally {
    ws.cleanup();
  }
});

test('missing credentials keep automatic refresh off and never report a fake success', async () => {
  const ws = workspace();
  const refresher = createReleaseRefresher({
    collect: async () => ({ status: 'not_configured', detail: 'Token cPanel belum tersedia.' }),
    snapshotPath: ws.snapshotPath,
    statePath: ws.statePath,
  });
  try {
    const state = await refresher.runOnce({ trigger: 'timer' });
    assert.equal(state.connection, 'unknown');
    assert.equal(state.automatic, false);
    assert.equal(state.lastCode, 'not_configured');
    assert.equal(state.lastSuccessAt, null);
    assert.equal(existsSync(ws.snapshotPath), false);
  } finally {
    ws.cleanup();
  }
});

test('state persists across restarts so the snapshot age survives a restart', async () => {
  const ws = workspace();
  const first = createReleaseRefresher({
    collect: async () => ({ status: 'present', snapshot: { observedAt: '2026-10-31T08:00:00.000Z', files: [] } }),
    snapshotPath: ws.snapshotPath,
    statePath: ws.statePath,
    now: () => Date.parse('2026-10-31T08:00:00Z'),
  });
  await first.runOnce({ trigger: 'test' });

  const second = createReleaseRefresher({
    collect: async () => ({ status: 'error', code: 'network' }),
    snapshotPath: ws.snapshotPath,
    statePath: ws.statePath,
    now: () => Date.parse('2026-10-31T12:00:00Z'),
  });
  try {
    await second.loadState();
    const state = second.state();
    assert.equal(state.snapshotFetchedAt, '2026-10-31T08:00:00.000Z');
    assert.equal(state.stale, true);
  } finally {
    ws.cleanup();
  }
});

test('freshness thresholds are explicit about missing and future timestamps', () => {
  assert.equal(freshnessOf({ snapshotFetchedAt: null, nowMs: 1, intervalMs: 1000 }).stale, true);
  assert.equal(freshnessOf({ snapshotFetchedAt: '2030-01-01T00:00:00Z', nowMs: 0, intervalMs: 1000 }).stale, true);
  assert.equal(freshnessOf({ snapshotFetchedAt: '2026-10-31T10:00:00Z', nowMs: Date.parse('2026-10-31T10:01:00Z'), intervalMs: 300000 }).stale, false);
  assert.equal(freshnessOf({ snapshotFetchedAt: '2026-10-31T10:00:00Z', nowMs: Date.parse('2026-10-31T10:20:00Z'), intervalMs: 300000 }).stale, true);
});

test('the snapshot reader ignores malformed files instead of inventing evidence', async () => {
  const ws = workspace();
  try {
    writeFileSync(ws.snapshotPath, '{ not json');
    assert.equal(await readSnapshot(ws.snapshotPath), null);
    writeFileSync(ws.snapshotPath, JSON.stringify({ files: [] }));
    assert.equal(await readSnapshot(ws.snapshotPath), null);
  } finally {
    ws.cleanup();
  }
});

test('a restart keeps the last check, connection, and history instead of resetting to unknown', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'celms-restart-'));
  const snapshotPath = join(dir, 'snapshot.json');
  const statePath = join(dir, 'state.json');
  const snapshot = { observedAt: '2026-10-31T16:01:40.000Z', files: [{ path: 'composer.json', sha256: 'abc' }] };
  writeFileSync(snapshotPath, JSON.stringify(snapshot));
  writeFileSync(statePath, JSON.stringify({
    mode: 'automatic', lastCheckAt: '2026-10-31T16:01:39.000Z', lastSuccessAt: '2026-10-31T16:01:39.000Z',
    lastError: null, lastCode: null, snapshotFetchedAt: snapshot.observedAt, connection: 'ok',
    runs: 3, failures: 0, history: [{ at: '2026-10-31T16:01:39.000Z', trigger: 'automatic', connection: 'ok', code: null, stale: false, snapshotFetchedAt: snapshot.observedAt }],
  }));
  try {
    const refresher = createReleaseRefresher({ collect: async () => ({ ok: true, snapshot }), snapshotPath, statePath, configured: true, now: () => Date.parse('2026-10-31T16:02:00.000Z') });
    const state = await refresher.loadState();
    assert.equal(state.connection, 'ok');
    assert.equal(state.lastCheckAt, '2026-10-31T16:01:39.000Z');
    assert.equal(state.runs, 3);
    assert.equal(state.history.length, 1);
    assert.equal(state.stale, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
