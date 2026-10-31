// Five-minute refresh scheduler for Release Monitor v1.
//
// Guarantees:
//   - one run at a time (a second trigger while running returns the in-flight run)
//   - a failed run never destroys the last good snapshot: it keeps the file and marks the
//     connection as failed/unknown with an explicit STALE indicator
//   - last check time and snapshot time are tracked separately, so "checked now" never implies
//     "fresh evidence"
//   - no credentials in state, log lines, or returned payloads
//
// Snapshot/state files live inside the dev-center workspace only. Nothing is written to the live
// host, the production app, or any database.

import { readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

export const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;
export const STALE_MULTIPLIER = 3;

export function freshnessOf({ snapshotFetchedAt, nowMs, intervalMs }) {
  if (!snapshotFetchedAt) return { stale: true, ageMs: null, reason: 'belum ada snapshot' };
  const ageMs = nowMs - Date.parse(snapshotFetchedAt);
  if (!Number.isFinite(ageMs) || ageMs < 0) return { stale: true, ageMs: null, reason: 'waktu snapshot tidak sah' };
  const stale = ageMs > intervalMs * STALE_MULTIPLIER;
  return { stale, ageMs, reason: stale ? 'snapshot lebih tua dari 3 interval' : null };
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}

async function writeJsonAtomic(path, value) {
  const temporary = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
}

/**
 * @param {object} options
 * @param {() => Promise<{status:string, snapshot?:object, code?:string, detail?:string}>} options.collect
 * @param {string} options.snapshotPath
 * @param {string} options.statePath
 * @param {number} [options.intervalMs]
 * @param {() => number} [options.now]
 * @param {(line:string, level?:string) => void} [options.log]
 */
export function createReleaseRefresher({
  collect,
  snapshotPath,
  statePath,
  intervalMs = DEFAULT_INTERVAL_MS,
  configured = true,
  now = () => Date.now(),
  log = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const state = {
    mode: 'idle',
    running: false,
    lastCheckAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastCode: null,
    snapshotFetchedAt: null,
    connection: configured ? 'unknown' : 'unknown',
    intervalMs,
    nextRunAt: null,
    runs: 0,
    failures: 0,
    history: [],
  };
  let inFlight = null;
  let timer = null;

  async function loadState() {
    const previous = await readJson(statePath);
    if (previous) {
      // Restore the whole last-known state so a restart does not erase the last check.
      for (const key of ['lastCheckAt', 'lastSuccessAt', 'lastError', 'lastCode', 'connection', 'snapshotFetchedAt', 'mode']) {
        if (previous[key] !== undefined && previous[key] !== null) state[key] = previous[key];
      }
      for (const key of ['runs', 'failures']) {
        if (Number.isFinite(previous[key])) state[key] = previous[key];
      }
      if (Array.isArray(previous.history)) state.history = previous.history.slice(-20);
      if (previous.lastCheckAt) state.stale = freshnessOf({ snapshotFetchedAt: state.snapshotFetchedAt, nowMs: now(), intervalMs }).stale;
    }
    // A snapshot written before this scheduler existed still counts as evidence, with its own time.
    if (!state.snapshotFetchedAt) {
      const existing = await readSnapshot(snapshotPath);
      if (existing?.observedAt) state.snapshotFetchedAt = existing.observedAt;
    }
    state.automatic = configured && state.lastCode !== 'not_configured';
    if (!configured) { state.connection = 'unknown'; state.lastCode = 'not_configured'; }
    return state;
  }

  async function persist() {
    try {
      await writeJsonAtomic(statePath, state);
    } catch (error) {
      log(`state tidak dapat ditulis: ${error.code || error.message}`, 'warn');
    }
  }

  function pushHistory(entry) {
    state.history = [...state.history, entry].slice(-20);
  }

  async function runOnce({ trigger = 'timer' } = {}) {
    if (inFlight) return inFlight;
    state.running = true;
    state.mode = trigger;
    state.runs += 1;
    const checkedAt = new Date(now()).toISOString();

    inFlight = (async () => {
      let result;
      try {
        result = await collect();
      } catch (error) {
        result = { status: 'error', code: 'collector_threw', detail: String(error?.message || error) };
      }

      state.lastCheckAt = checkedAt;
      if (result?.status === 'present' && result.snapshot) {
        await writeJsonAtomic(snapshotPath, result.snapshot);
        state.snapshotFetchedAt = result.snapshot.observedAt;
        state.lastSuccessAt = checkedAt;
        state.lastError = null;
        state.lastCode = null;
        state.connection = 'ok';
      } else if (result?.status === 'not_configured') {
        state.connection = 'unknown';
        state.lastCode = 'not_configured';
        state.lastError = result.detail || 'token cPanel belum tersedia';
      } else {
        state.connection = 'failed';
        state.lastCode = result?.code || 'error';
        state.lastError = result?.detail || 'refresh gagal';
        state.failures += 1;
      }

      const freshness = freshnessOf({ snapshotFetchedAt: state.snapshotFetchedAt, nowMs: now(), intervalMs });
      pushHistory({
        at: checkedAt,
        trigger,
        connection: state.connection,
        code: state.lastCode,
        stale: freshness.stale,
        snapshotFetchedAt: state.snapshotFetchedAt,
      });
      log(
        `release-refresh trigger=${trigger} connection=${state.connection} status=${result?.status} snapshot=${state.snapshotFetchedAt ?? 'none'} stale=${freshness.stale}`,
      );
      state.running = false;
      state.nextRunAt = new Date(now() + intervalMs).toISOString();
      await persist();
      return snapshot();
    })().finally(() => {
      inFlight = null;
    });

    return inFlight;
  }

  function snapshot() {
    const freshness = freshnessOf({ snapshotFetchedAt: state.snapshotFetchedAt, nowMs: now(), intervalMs });
    return {
      mode: state.mode,
      running: state.running,
      intervalMs,
      lastCheckAt: state.lastCheckAt,
      lastSuccessAt: state.lastSuccessAt,
      snapshotFetchedAt: state.snapshotFetchedAt,
      snapshotAgeMs: freshness.ageMs,
      stale: freshness.stale,
      staleReason: freshness.reason,
      connection: state.connection,
      lastCode: state.lastCode,
      lastError: state.lastError,
      nextRunAt: state.nextRunAt,
      runs: state.runs,
      failures: state.failures,
      history: state.history,
      automatic: configured && state.lastCode !== 'not_configured',
    };
  }

  function start() {
    if (timer) return snapshot();
    const tick = async () => {
      await runOnce({ trigger: 'timer' });
      timer = setTimer(tick, intervalMs);
      if (typeof timer?.unref === 'function') timer.unref();
    };
    state.nextRunAt = new Date(now() + intervalMs).toISOString();
    timer = setTimer(tick, intervalMs);
    if (typeof timer?.unref === 'function') timer.unref();
    state.mode = 'scheduled';
    return snapshot();
  }

  function stop() {
    if (timer) clearTimer(timer);
    timer = null;
    return snapshot();
  }

  return { state: snapshot, loadState, runOnce, start, stop, intervalMs, paths: { snapshotPath, statePath } };
}

/** Reads the last snapshot from disk without touching the network. */
export async function readSnapshot(snapshotPath) {
  if (!existsSync(snapshotPath)) return null;
  const value = await readJson(snapshotPath);
  return value && typeof value.observedAt === 'string' ? value : null;
}
