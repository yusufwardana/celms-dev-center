import { execFile } from 'node:child_process';

export const MAX_PARALLEL = 4;
export const TARGET_IMAGES = new Set(['node.exe', 'php.exe', 'mysqld.exe', 'mysql.exe', 'php-cgi.exe']);

export function parseTasklistCsv(stdout) {
  const rows = [];
  const text = String(stdout || '').trim();
  if (!text) return rows;
  const lines = text.split(/\r?\n/);
  for (const line of lines.slice(1)) {
    const cells = line.match(/"([^"]*)"|([^,]+)/g);
    if (!cells || cells.length < 2) continue;
    const clean = cells.map(c => c.replace(/^"|"$/g, '').trim());
    const pid = Number.parseInt(clean[1], 10);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    rows.push({
      image: (clean[0] || '').toLowerCase(),
      pid,
      session: clean[2] || '',
      mem: clean[4] || '',
    });
  }
  return rows;
}

function listWindowsProcesses() {
  return new Promise(resolve => {
    execFile('tasklist', ['/FO', 'CSV', '/NH'], { windowsHide: true }, (error, stdout) => {
      if (error) return resolve({ ok: false, error: String(error.message || error).slice(0, 500), rows: [] });
      resolve({ ok: true, rows: parseTasklistCsv(stdout) });
    });
  });
}

export function isTargetProcess(row) {
  return TARGET_IMAGES.has(String(row.image || '').toLowerCase());
}

export function validateWorkerResult(result) {
  const errors = [];
  if (!result || typeof result !== 'object') return { ok: false, errors: ['result harus object'] };
  if (!Number.isInteger(result.pid) || result.pid <= 0) errors.push('pid harus integer positif');
  if (typeof result.image !== 'string' || !result.image) errors.push('image harus string tak kosong');
  if (!['done', 'failed', 'skipped'].includes(result.status)) errors.push('status harus done|failed|skipped');
  if (typeof result.summary !== 'string') errors.push('summary harus string');
  if (result.finishedAt && Number.isNaN(Date.parse(result.finishedAt))) errors.push('finishedAt harus ISO date valid');
  return { ok: errors.length === 0, errors };
}

export class ProcessDispatcher {
  #seen = new Set();
  #active = new Map();
  #queue = [];
  #maxParallel;
  #spawnWorker;

  constructor({ spawnWorker, maxParallel = MAX_PARALLEL, seedPids = [] } = {}) {
    if (typeof spawnWorker !== 'function') throw new Error('spawnWorker callback wajib function(pid, proc)');
    this.#maxParallel = Math.min(Math.max(1, maxParallel | 0 || 1), MAX_PARALLEL);
    this.#spawnWorker = spawnWorker;
    for (const pid of seedPids) this.#seen.add(pid);
  }

  get activeCount() { return this.#active.size; }
  get queuedCount() { return this.#queue.length; }
  get handledPids() { return [...this.#seen]; }

  markSeed(rows) {
    for (const row of rows) if (isTargetProcess(row)) this.#seen.add(row.pid);
  }

  detectNew(rows) {
    const fresh = [];
    for (const row of rows) {
      if (!isTargetProcess(row)) continue;
      if (this.#seen.has(row.pid) || this.#active.has(row.pid)) continue;
      if (this.#queue.some(item => item.pid === row.pid)) continue;
      this.#seen.add(row.pid);
      fresh.push({ image: row.image, pid: row.pid });
    }
    return fresh;
  }

  async dispatch(procs) {
    const ordered = [...procs].sort((a, b) => a.pid - b.pid);
    const skipped = [];
    const started = [];
    for (const proc of ordered) {
      if (this.#active.has(proc.pid)) {
        skipped.push({ pid: proc.pid, status: 'skipped', reason: 'sudah aktif' });
        continue;
      }
      if (this.#active.size >= this.#maxParallel) {
        if (!this.#queue.some(item => item.pid === proc.pid)) this.#queue.push(proc);
        skipped.push({ pid: proc.pid, status: 'skipped', reason: 'cap penuh, masuk antre' });
        continue;
      }
      started.push(this.#runOne(proc));
    }
    const done = await Promise.all(started);
    return [...done, ...skipped].sort((a, b) => a.pid - b.pid);
  }

  async #runOne(proc) {
    const task = (async () => {
      try {
        const raw = await this.#spawnWorker(proc.pid, proc);
        const result = { pid: proc.pid, image: proc.image, status: 'done', summary: '', finishedAt: new Date().toISOString(), ...(raw || {}) };
        const check = validateWorkerResult(result);
        return check.ok ? result : { ...result, status: 'failed', summary: `skema invalid: ${check.errors.join('; ')}` };
      } catch (error) {
        return { pid: proc.pid, image: proc.image, status: 'failed', summary: String(error?.message || error).slice(0, 500), finishedAt: new Date().toISOString() };
      }
    })();
    this.#active.set(proc.pid, task);
    try {
      return await task;
    } finally {
      this.#active.delete(proc.pid);
      const next = this.#queue.shift();
      if (next) void this.#runOne(next);
    }
  }

  async pollOnce({ list = listWindowsProcesses } = {}) {
    const snapshot = await list();
    if (!snapshot.ok) return { ok: false, error: snapshot.error, dispatched: [] };
    const fresh = this.detectNew(snapshot.rows);
    const dispatched = await this.dispatch(fresh);
    return { ok: true, fresh, dispatched, active: this.activeCount, queued: this.queuedCount };
  }

  static async watch({ intervalMs = 5000, list, onCycle, signal } = {}, deps = {}) {
    const dispatcher = deps.dispatcher || new ProcessDispatcher(deps);
    const lister = list || listWindowsProcesses;
    const first = await lister();
    if (first.ok) dispatcher.markSeed(first.rows);
    const loop = async () => {
      if (signal?.aborted) return;
      const cycle = await dispatcher.pollOnce({ list: lister });
      await onCycle?.(cycle);
    };
    await loop();
    const timer = setInterval(() => { loop().catch(() => {}); }, intervalMs);
    if (signal) signal.addEventListener('abort', () => clearInterval(timer), { once: true });
    return { dispatcher, stop: () => clearInterval(timer) };
  }
}
