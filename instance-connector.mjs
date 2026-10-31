import { access, readdir, readFile, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { parseVersionDefaults } from './versions.mjs';

const CHECK_STATES = new Set(['present', 'missing', 'unknown', 'error']);

function check(id, label, status, detail, evidence = null) {
  if (!CHECK_STATES.has(status)) throw new Error(`status check tidak dikenal: ${status}`);
  return { id, label, status, detail, evidence };
}

async function exists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function readJson(target) {
  try {
    return JSON.parse(await readFile(target, 'utf8'));
  } catch {
    return null;
  }
}

function exec(command, args, cwd, timeout = 8000) {
  return new Promise(resolve => {
    execFile(command, args, { cwd, timeout, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      if (error) {
        const missing = error.code === 'ENOENT';
        resolve({ ok: false, missing, output: String(stdout || '').trim() });
        return;
      }
      resolve({ ok: true, missing: false, output: String(stdout || '').trim() });
    });
  });
}

export function probeTcp(host, port, timeoutMs = 1500) {
  return new Promise(resolve => {
    const socket = net.connect({ host, port });
    const finish = result => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish({ reachable: true }));
    socket.once('timeout', () => finish({ reachable: false, reason: 'batas waktu koneksi' }));
    socket.once('error', error => finish({ reachable: false, reason: error.code === 'ECONNREFUSED' ? 'koneksi ditolak' : 'koneksi gagal' }));
  });
}

/**
 * Observasi read-only satu instalasi CELMS di filesystem.
 *
 * Tidak pernah membaca isi `.env`, kredensial, atau data pengguna. Setiap
 * klaim membawa bukti; yang tidak dapat diperiksa dilaporkan `unknown`.
 */
export async function observeLocalInstance(rootPath, options = {}) {
  if (typeof rootPath !== 'string' || rootPath.trim() === '') throw new Error('rootPath wajib diisi.');
  const root = path.resolve(rootPath);
  const observedAt = new Date().toISOString();
  const checks = [];

  let rootIsDirectory = false;
  try {
    rootIsDirectory = (await stat(root)).isDirectory();
  } catch {
    rootIsDirectory = false;
  }

  if (!rootIsDirectory) {
    return {
      rootPath: root,
      observedAt,
      status: 'missing',
      app: null,
      git: { status: 'unknown', detail: 'folder tidak tersedia' },
      logs: { status: 'unknown', detail: 'folder tidak tersedia' },
      database: { status: 'unknown', detail: 'folder tidak tersedia' },
      checks: [check('root', 'Folder aplikasi', 'missing', `Folder ${root} tidak dapat dibaca.`)],
    };
  }

  checks.push(check('root', 'Folder aplikasi', 'present', 'Folder dapat dibaca.', root));

  const composerPath = path.join(root, 'composer.json');
  const composer = await readJson(composerPath);
  checks.push(composer
    ? check('composer', 'Manifest Composer', 'present', 'composer.json valid.', composerPath)
    : check('composer', 'Manifest Composer', 'missing', 'composer.json tidak ditemukan atau bukan JSON valid.', composerPath));

  const artisan = await exists(path.join(root, 'artisan'));
  checks.push(check('artisan', 'Artisan', artisan ? 'present' : 'missing', artisan ? 'artisan tersedia.' : 'artisan tidak ditemukan.'));

  const vendor = await exists(path.join(root, 'vendor/autoload.php'));
  checks.push(check('vendor', 'Dependency terpasang', vendor ? 'present' : 'missing', vendor ? 'vendor/autoload.php tersedia.' : 'vendor/autoload.php tidak ditemukan.'));

  const envExists = await exists(path.join(root, '.env'));
  checks.push(check('env', 'Konfigurasi lokal', envExists ? 'present' : 'missing', envExists ? '.env ada; isi tidak dibaca.' : '.env tidak ditemukan.'));

  let version = null;
  try {
    version = parseVersionDefaults(await readFile(path.join(root, 'config/version.php'), 'utf8'));
    checks.push(check('version', 'Penanda versi', 'present', 'Default versi dibaca dari config/version.php (bukan runtime).'));
  } catch {
    checks.push(check('version', 'Penanda versi', 'missing', 'config/version.php tidak ditemukan.'));
  }

  const git = await observeGit(root);
  checks.push(check('git', 'Repositori Git', git.status === 'present' ? 'present' : git.status === 'error' ? 'error' : 'unknown', git.detail));

  const logs = await observeLogs(root);
  checks.push(check('logs', 'Log aplikasi', logs.status === 'present' ? 'present' : 'missing', logs.detail));

  const database = await observeDatabase(options.database);
  checks.push(check('database', 'Database', database.status === 'unknown' ? 'unknown' : database.status === 'present' ? 'present' : 'error', database.detail));

  const errored = checks.some(item => item.status === 'error');
  const criticalMissing = ['composer', 'artisan'].some(id => checks.find(item => item.id === id)?.status === 'missing');
  const status = errored ? 'error' : criticalMissing ? 'missing' : 'ok';

  return {
    rootPath: root,
    observedAt,
    status,
    app: {
      name: composer?.name ?? null,
      description: composer?.description ?? null,
      php: composer?.require?.php ?? null,
      framework: composer?.require?.['laravel/framework'] ? 'Laravel' : null,
      frameworkVersion: composer?.require?.['laravel/framework'] ?? null,
      version: version?.version ?? null,
      build: version?.build ?? null,
      releaseDate: version?.releaseDate ?? null,
      versionSource: version?.source ?? null,
      dependencies: Object.entries(composer?.require ?? {}).map(([name, constraint]) => ({ name, constraint: String(constraint) })),
    },
    git,
    logs,
    database,
    checks,
  };
}

async function observeGit(root) {
  const head = await exec('git', ['-C', root, 'rev-parse', '--short', 'HEAD']);
  if (!head.ok) {
    return { status: head.missing ? 'unknown' : 'unknown', repository: false, detail: head.missing ? 'git tidak tersedia di PATH.' : 'Folder bukan repositori Git atau belum punya commit.' };
  }

  const [branch, status] = await Promise.all([
    exec('git', ['-C', root, 'branch', '--show-current']),
    exec('git', ['-C', root, 'status', '--porcelain']),
  ]);
  const entries = status.ok ? status.output.split(/\r?\n/).filter(Boolean).length : null;

  return {
    status: 'present',
    repository: true,
    branch: branch.ok ? (branch.output || 'detached') : null,
    commit: head.output || null,
    dirtyEntries: entries,
    detail: `Commit ${head.output || 'tidak diketahui'} pada ${branch.ok ? (branch.output || 'detached') : 'branch tidak terbaca'}${entries === null ? '' : `, ${entries} entri berubah`}.`,
  };
}

async function observeLogs(root) {
  const directory = path.join(root, 'storage/logs');
  let files;
  try {
    files = await readdir(directory);
  } catch {
    return { status: 'missing', directory, detail: 'storage/logs tidak ditemukan.' };
  }

  const logFiles = files.filter(name => name.endsWith('.log'));
  if (!logFiles.length) return { status: 'missing', directory, fileCount: 0, detail: 'Tidak ada berkas .log. Status error tidak dapat diverifikasi.' };

  let latest = null;
  for (const name of logFiles) {
    try {
      const info = await stat(path.join(directory, name));
      if (!latest || info.mtimeMs > latest.mtimeMs) latest = { name, mtimeMs: info.mtimeMs, bytes: info.size };
    } catch { /* berkas berubah saat dibaca; lewati */ }
  }

  return {
    status: 'present',
    directory,
    fileCount: logFiles.length,
    latestFile: latest?.name ?? null,
    latestModifiedAt: latest ? new Date(latest.mtimeMs).toISOString() : null,
    latestBytes: latest?.bytes ?? null,
    detail: latest
      ? `Berkas terbaru ${latest.name}, ${latest.bytes} byte, diubah ${new Date(latest.mtimeMs).toISOString()}. Isi log tidak dibaca.`
      : 'Berkas log ada tetapi metadata tidak terbaca.',
  };
}

async function observeDatabase(database) {
  if (!database || typeof database !== 'object') {
    return { status: 'unknown', detail: 'Tidak diperiksa: dashboard tidak membaca kredensial database.' };
  }

  const { host, port } = database;
  if (typeof host !== 'string' || !Number.isInteger(port)) {
    return { status: 'unknown', detail: 'Host/port database tidak dideklarasikan; kredensial tidak dibaca.' };
  }

  const result = await probeTcp(host, port);
  return result.reachable
    ? { status: 'present', host, port, detail: `Port ${host}:${port} menerima koneksi. Skema tidak diperiksa.` }
    : { status: 'unknown', host, port, detail: `Port ${host}:${port} tidak dapat dihubungi (${result.reason}).` };
}
