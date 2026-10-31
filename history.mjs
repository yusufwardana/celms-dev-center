import { mkdirSync, readFileSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export class HistoryStore {
  #state;
  #file;
  #sanitize;

  constructor(directory, sanitize = value => value) {
    this.#sanitize = sanitize;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.#file = path.join(directory, 'history.json');
    try {
      this.#state = JSON.parse(readFileSync(this.#file, 'utf8'));
      if (this.#state.schemaVersion !== 1 || !Array.isArray(this.#state.jobs) || !Array.isArray(this.#state.audit)
        || this.#state.jobs.some(job => !job || typeof job.id !== 'string' || typeof job.status !== 'string')) throw new Error('invalid');
    } catch (error) {
      if (error.code !== 'ENOENT') throw new Error('Riwayat tidak valid. File asli dipertahankan; perbaiki atau pulihkan sebelum memulai.');
      this.#state = { schemaVersion: 1, jobs: [], audit: [] };
    }
    const next = structuredClone(this.#state);
    for (const job of next.jobs) {
      if (['running', 'queued'].includes(job.status)) {
        job.status = 'interrupted';
        job.finishedAt = new Date().toISOString();
        job.output = `${job.output || ''}\n[Dashboard restart. Hasil proses sebelumnya tidak dapat dipastikan; periksa sebelum mengulang.]`;
        next.audit.push(this.#event(job, 'recovered_after_restart'));
      }
    }
    this.#commit(next);
  }

  get jobs() { return structuredClone(this.#state.jobs); }
  get audit() { return structuredClone(this.#state.audit); }

  #event(job, event) {
    return { id: randomUUID(), jobId: job.id, action: job.action || null, target: job.target || null, event, status: job.status, at: new Date().toISOString() };
  }

  record(job, event) {
    const next = structuredClone(this.#state);
    const safeJob = structuredClone(job);
    if (typeof safeJob.output === 'string') safeJob.output = this.#sanitize(safeJob.output);
    const index = next.jobs.findIndex(item => item.id === job.id);
    if (index < 0) next.jobs.unshift(safeJob);
    else next.jobs[index] = safeJob;
    next.audit.push(this.#event(safeJob, event));
    this.#commit(next);
  }

  #commit(next) {
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    let descriptor;
    try {
      descriptor = openSync(temporary, 'wx', 0o600);
      writeFileSync(descriptor, JSON.stringify(next, null, 2), 'utf8');
      fsyncSync(descriptor);
      closeSync(descriptor);
      descriptor = undefined;
      renameSync(temporary, this.#file);
      this.#state = next;
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
      rmSync(temporary, { force: true });
    }
  }
}
