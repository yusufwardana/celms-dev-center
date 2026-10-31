import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';

function validateCommand(command, args, timeoutMs) {
  if (typeof command !== 'string' || !command || /["'`$&|<>]/.test(command) || /;\s/.test(command)) throw new Error('executable tidak valid: gunakan executable file yang tersedia, bukan shell fragment');
  if (typeof command !== 'string' || command.trim() !== command) throw new Error('executable tidak valid: tidak boleh diawali/diakhiri spasi');
  if (!Array.isArray(args) || args.some(item => typeof item !== 'string' || /[\0]/.test(item))) throw new Error('argument tidak valid: hanya string tanpa karakter NUL');
  if (!(Number.isInteger(timeoutMs) && (timeoutMs === 0 || (timeoutMs >= 100 && timeoutMs <= 90000)))) throw new Error('timeout tidak valid: 0 (tanpa batas, hanya server terkelola) atau 100 sampai 90000 ms');
}

export class ProcessRunner {
  #root;
  #registry = new Map();
  lastTimeoutError = null;

  constructor(root) {
    this.#root = path.resolve(root);
  }

  isOwned(pid) {
    return [...this.#registry.values()].some(job => job.child.pid === pid);
  }

  active() {
    return [...this.#registry.values()].map(job => ({
      id: job.id,
      pid: job.child?.pid ?? null,
      category: job.category,
      label: job.label,
      target: this.#root,
      startedAt: job.startedAt,
    }));
  }

  setLastTimeoutError(message) {
    this.lastTimeoutError = message ? String(message).slice(0, 2000) : null;
  }

  clearAfterRestart(reason = 'Dashboard start ulang.') {
    for (const job of this.#registry.values()) {
      try { job.child?.kill?.(); } catch {}
    }
    this.#registry.clear();
  }

  start({ command, args, timeoutMs, category = 'diagnostic', label = command }) {
    validateCommand(command, args, timeoutMs);
    const id = randomUUID();
    const child = spawn(command, args, { cwd: this.#root, shell: false, windowsHide: true, env: process.env });
    const job = {
      id,
      pid: child.pid || null,
      category,
      label,
      target: this.#root,
      status: 'running',
      startedAt: new Date().toISOString(),
      child,
      output: '',
      error: '',
      finishedAt: null,
      exitCode: null,
      cancelRequestedAt: null,
      cancelReason: null,
    };
    this.#registry.set(id, job);
    const timer = timeoutMs > 0
      ? setTimeout(() => {
        this.cancel(id, 'timeout').catch(() => {});
        this.setLastTimeoutError(`Perintah melampaui ${timeoutMs} ms dan dihentikan.`);
      }, timeoutMs)
      : null;
    const finish = (code, signal) => {
      if (timer) clearTimeout(timer);
      if (this.#registry.has(id)) this.#registry.delete(id);
      if (job.status === 'running') {
        job.status = 'interrupted';
        job.exitCode = code;
        job.finishedAt = new Date().toISOString();
        job.output = `${job.output || ''}${job.error ? `\n${job.error}` : ''}\n[Proses berhenti (code ${code ?? 'null'}, sinyal ${signal || 'tidak diketahui'}) sebelum dashboard mencatat hasilnya. Periksa ulang sebelum mengulang.]`;
      }
    };
    child.stdout?.on('data', chunk => { job.output += chunk.toString(); });
    child.stderr?.on('data', chunk => { job.error += chunk.toString(); });
    child.on('close', finish);
    child.on('error', () => finish(-1, 'spawn-error'));
    return job;
  }

  async startManagedServer(port, host, command, args) {
    if (!Number.isInteger(port) || port < 1 || port > 65535 || (host !== '127.0.0.1' && host !== 'localhost')) throw new Error('server terkelola hanya loopback dan port valid');
    if (this.isOwned(process.pid) || this.#registry.size > 0) return { status: 'busy', detail: 'Satu server terkelola aktif. Hentikan dulu sebelum memulai yang lain.' };
    const busy = await new Promise(resolve => {
      const probe = net.connect({ port, host: '127.0.0.1' }, () => { probe.destroy(); resolve(true); });
      probe.on('error', () => resolve(false));
      setTimeout(() => { probe.destroy(); resolve(true); }, 1500);
    });
    if (busy) return { status: 'port_busy', port, detail: `Port ${port} sudah dipakai. Dashboard tidak mengambil alih proses asing.` };
    const job = this.start({ command, args, timeoutMs: 90000, category: 'managed-server', label: `server:${port}` });
    job.port = port;
    job.host = host;
    return { status: 'started', job: { id: job.id, pid: job.pid, port, host, target: job.target, startedAt: job.startedAt } };
  }

  async cancel(id, reason = 'user') {
    const job = this.#registry.get(id);
    if (!job) return { killed: false, detail: 'Proses tidak lagi dikelola dashboard.' };
    job.cancelRequestedAt = new Date().toISOString();
    job.cancelReason = reason;
    job.status = 'cancelled';
    job.finishedAt = new Date().toISOString();
    if (process.platform === 'win32') {
      await new Promise(resolve => execFile('taskkill', ['/PID', String(job.child.pid), '/T', '/F'], () => resolve()));
    } else {
      try { job.child.kill('SIGTERM'); } catch {}
    }
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && this.#registry.has(id)) await new Promise(resolve => setTimeout(resolve, 100));
    if (this.#registry.has(id)) {
      if (process.platform !== 'win32') {
        try { job.child.kill('SIGKILL'); } catch {}
      }
      this.#registry.delete(id);
      job.output = `${job.output || ''}\n[Pembatalan diminta (${reason}); proses dihentikan paksa sesudah batas tunggu.]`;
      return { killed: true, pid: job.pid, forced: true };
    }
    job.output = `${job.output || ''}${job.error ? `\n${job.error}` : ''}\n[Proses dibatalkan (${reason}).]`;
    return { killed: true, pid: job.pid };
  }
}
