import { mkdir, readFile, writeFile, readdir, access, open, rename } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

export const testDatabase = Object.freeze({ host: '127.0.0.1', port: 13308, database: 'celms_auth_test', username: 'celms_local_user' });
let preparing = null;

export function assertTestServer(info, dataDirectory) {
  const normalize = value => path.resolve(value).replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
  if (Number(info.port) !== testDatabase.port || normalize(info.datadir) !== normalize(dataDirectory)) {
    throw new Error('Port 13308 digunakan MySQL lain. Hentikan instance yang memakai port tersebut; database aplikasi tidak akan digunakan untuk tes.');
  }
}

export function ownsDataDirectory(commandLine, directory) {
  const normalized = commandLine.replaceAll('"', '').replaceAll('/', '\\').toLowerCase();
  const argument = '--datadir=' + directory.replaceAll('/', '\\').toLowerCase();
  const position = normalized.indexOf(argument);
  return position >= 0 && (position + argument.length === normalized.length || /\s/.test(normalized[position + argument.length]));
}

async function ownsProcess(pid, directory) {
  const powershell = path.join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const output = await command(powershell, ['-NoProfile', '-NonInteractive', '-Command', `$p=Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}'; if ($p.Name -eq 'mysqld.exe') { $p.CommandLine }`], { timeout: 15000 });
  return ownsDataDirectory(output, directory);
}

export function portIsOpen(port) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: testDatabase.host, port });
    const finish = value => { socket.destroy(); resolve(value); };
    socket.setTimeout(800);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.once('timeout', () => finish(false));
  });
}

export async function ensureTestListener({ isOpen, start, delay = () => new Promise(resolve => setTimeout(resolve, 1000)), attempts = 120 }) {
  if (await isOpen()) return;
  await start();
  for (let i = 0; i < attempts; i++) {
    if (await isOpen()) return;
    await delay();
  }
  throw new Error('MySQL tes belum siap setelah dinyalakan. Periksa server-error.log pada folder mysql-test.');
}

export async function waitForProcessExit({ isAlive, delay = () => new Promise(resolve => setTimeout(resolve, 500)), attempts = 120 }) {
  for (let i = 0; i < attempts; i++) {
    if (!isAlive()) return;
    await delay();
  }
  throw new Error('MySQL tes masih menyelesaikan startup/shutdown. Tunggu proses selesai dan periksa server-error.log sebelum mengulang validasi.');
}

async function command(executable, args, { input = '', timeout = 120000, log = null } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, shell: false });
    let output = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Persiapan MySQL tes melewati batas waktu.')); }, timeout);
    child.stdout.on('data', b => { output = (output + b).slice(-32000); });
    child.stderr.on('data', b => { output = (output + b).slice(-32000); });
    child.on('error', () => { clearTimeout(timer); reject(new Error('Executable MySQL tidak dapat dijalankan.')); });
    child.on('close', async code => {
      clearTimeout(timer);
      if (log) await writeFile(log, output).catch(() => {});
      if (code !== 0) reject(new Error('MySQL tes gagal dijalankan. Periksa log instance tes di Dev Center.'));
      else resolve(output.trim());
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

async function binaries() {
  if (process.env.CELMS_TEST_MYSQL_BIN) {
    const daemon = path.resolve(process.env.CELMS_TEST_MYSQL_BIN);
    await access(daemon);
    return { daemon, client: path.join(path.dirname(daemon), 'mysql.exe') };
  }
  const base = path.join(process.env.ProgramFiles || 'C:/Program Files', 'MySQL');
  const installed = (await readdir(base)).sort().reverse();
  for (const name of installed) {
    const bin = path.join(base, name, 'bin');
    try { await access(path.join(bin, 'mysqld.exe')); await access(path.join(bin, 'mysql.exe')); }
    catch { continue; }
    return { daemon: path.join(bin, 'mysqld.exe'), client: path.join(bin, 'mysql.exe') };
  }
  throw new Error('MySQL Server belum ditemukan. Atur CELMS_TEST_MYSQL_BIN ke mysqld.exe untuk instance tes.');
}

async function prepare(onProgress) {
  if (process.platform !== 'win32') throw new Error('Launcher MySQL tes otomatis tersedia pada Windows.');
  const root = path.join(process.env.LOCALAPPDATA || os.homedir(), 'CELMS-Dev-Center', 'data', 'mysql-test');
  const datadir = path.join(root, 'data');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const statePath = path.join(root, 'managed.json');
  let state;
  try { state = JSON.parse(await readFile(statePath, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Konfigurasi MySQL tes rusak. Pulihkan managed.json; data dipertahankan.');
    if (await portIsOpen(testDatabase.port)) throw new Error('Port 13308 sudah digunakan. Instance tes belum terdaftar; periksa proses pemilik port.');
    try { await access(datadir); throw new Error('Direktori data tes sudah ada tanpa identitas. Periksa folder mysql-test; tidak diinisialisasi ulang.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    state = { kind: 'celms-managed-test-mysql-v1', rootPassword: randomBytes(32).toString('hex'), password: randomBytes(32).toString('hex'), initialized: false };
    await writeFile(statePath, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
  }
  if (state.kind !== 'celms-managed-test-mysql-v1' || !/^[a-f0-9]{64}$/.test(state.password || '') || !/^[a-f0-9]{64}$/.test(state.rootPassword || '')) {
    throw new Error('Identitas MySQL tes tidak valid. Data dipertahankan.');
  }
  const bin = await binaries();
  if (!state.initialized) {
    onProgress('Menyiapkan direktori MySQL tes pertama kali…');
    await command(bin.daemon, ['--no-defaults', '--initialize-insecure', '--datadir=' + datadir], { log: path.join(root, 'initialize.log') });
    state.initialized = true;
    await writeFile(statePath + '.tmp', JSON.stringify(state), { mode: 0o600 });
    await rename(statePath + '.tmp', statePath);
  }
  const adminFile = path.join(root, 'admin.cnf');
  await writeFile(adminFile, `[client]\nuser=root\npassword=${state.rootPassword}\nhost=127.0.0.1\nport=13308\nprotocol=tcp\n`, { mode: 0o600 });
  if (!await portIsOpen(testDatabase.port)) {
    for (const pidFile of ['launcher.pid', 'mysqld.pid']) {
      let pid;
      try { pid = Number((await readFile(path.join(root, pidFile), 'utf8')).trim()); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (!Number.isSafeInteger(pid) || pid < 1) continue;
      if (!await ownsProcess(pid, datadir)) continue;
      let listenerReady = false;
      await waitForProcessExit({ attempts: 240, isAlive: () => {
        if (listenerReady) return false;
        try { process.kill(pid, 0); return true; } catch { return false; }
      }, delay: async () => {
        listenerReady = await portIsOpen(testDatabase.port);
        if (!listenerReady) await new Promise(resolve => setTimeout(resolve, 500));
      } });
      if (await portIsOpen(testDatabase.port)) break;
    }
  }
  await ensureTestListener({ isOpen: () => portIsOpen(testDatabase.port), start: async () => {
    onProgress('Menyalakan MySQL tes di 127.0.0.1:13308…');
    const log = await open(path.join(root, 'server-output.log'), 'a');
    const child = spawn(bin.daemon, ['--no-defaults', '--datadir=' + datadir, '--port=13308', '--bind-address=127.0.0.1', '--mysqlx=OFF', '--skip-log-bin', '--innodb-flush-log-at-trx-commit=2', '--pid-file=' + path.join(root, 'mysqld.pid'), '--log-error=' + path.join(root, 'server-error.log')], {
      detached: true, windowsHide: true, stdio: ['ignore', log.fd, log.fd],
    });
    try {
      await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', () => reject(new Error('Proses MySQL tes gagal dimulai. Periksa executable MySQL.'))); });
      await writeFile(path.join(root, 'launcher.pid'), String(child.pid), { mode: 0o600 });
      child.unref();
    } finally { await log.close(); }
  } });
  const query = 'SELECT @@port, @@datadir;';
  let info;
  try { info = await command(bin.client, ['--defaults-extra-file=' + adminFile, '--batch', '--raw', '--skip-column-names'], { input: query }); }
  catch {
    // Only a newly initialized, owned data directory may have a passwordless root.
    if (state.configured) throw new Error('MySQL pada port 13308 tidak cocok dengan kredensial instance tes. Periksa pemilik port; database lain tidak digunakan.');
    info = await command(bin.client, ['--no-defaults', '--host=127.0.0.1', '--port=13308', '--user=root', '--batch', '--raw', '--skip-column-names'], { input: query });
    const [port, directory] = info.split('\t');
    assertTestServer({ port, datadir: directory }, datadir);
    await command(bin.client, ['--no-defaults', '--host=127.0.0.1', '--port=13308', '--user=root'], { input: `ALTER USER 'root'@'localhost' IDENTIFIED BY '${state.rootPassword}';` });
  }
  const [port, directory] = info.split('\t');
  assertTestServer({ port, datadir: directory }, datadir);
  await command(bin.client, ['--defaults-extra-file=' + adminFile], { input: `CREATE DATABASE IF NOT EXISTS celms_auth_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; CREATE USER IF NOT EXISTS 'celms_local_user'@'127.0.0.1' IDENTIFIED BY '${state.password}'; ALTER USER 'celms_local_user'@'127.0.0.1' IDENTIFIED BY '${state.password}'; GRANT ALL PRIVILEGES ON celms_auth_test.* TO 'celms_local_user'@'127.0.0.1';` });
  state.configured = true;
  await writeFile(statePath + '.tmp', JSON.stringify(state), { mode: 0o600 });
  await rename(statePath + '.tmp', statePath);
  const storage = path.join(root, 'storage');
  for (const directory of ['app/public', 'framework/cache/data', 'framework/sessions', 'framework/views', 'logs', 'bootstrap/cache']) await mkdir(path.join(storage, directory), { recursive: true });
  onProgress('MySQL tes siap; database dan storage terisolasi.');
  return { password: state.password, storage, root };
}

export function ensureTestDatabase(onProgress = () => {}) {
  if (!preparing) preparing = prepare(onProgress).finally(() => { preparing = null; });
  return preparing;
}
