import { readFile, mkdir, writeFile, readdir, lstat } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { inventory } from './patch-builder.mjs';
import { ensureTestDatabase } from './test-database.mjs';

export async function verificationInputs(sourceRoot) {
  const files = {};
  async function visit(relative) {
    let info;
    try {
      info = await lstat(path.join(sourceRoot, relative));
    } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    }
    if (info.isSymbolicLink()) throw new Error('Symlink input tes ditolak.');
    if (info.isDirectory()) {
      for (const name of (await readdir(path.join(sourceRoot, relative))).sort())
        await visit(relative + '/' + name);
    } else if (info.isFile())
      files[relative] = createHash('sha256')
        .update(await readFile(path.join(sourceRoot, relative)))
        .digest('hex');
  }
  await visit('tests');
  await visit('phpunit.xml.dist');
  return createHash('sha256').update(JSON.stringify(files)).digest('hex');
}
export async function validationEvidence(root, digest, sourceRoot = null) {
  if (!/^[a-f0-9]{64}$/.test(digest)) return null;
  try {
    const value = JSON.parse(await readFile(path.join(root, digest + '.json'), 'utf8'));
    if (value.candidateDigest !== digest) return null;
    if (sourceRoot && value.inputsDigest !== (await verificationInputs(sourceRoot))) return null;
    return value;
  } catch {
    return null;
  }
}
function executePhp(sourceRoot, args, env, timeoutMs, label = 'Proses PHP') {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.CELMS_PHP || 'php', args, {
      cwd: sourceRoot,
      env,
      windowsHide: true,
      shell: false,
    });
    let output = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${label} melewati batas ${Math.round(timeoutMs / 1000)} detik. Periksa beban komputer dan ulangi validasi.`));
    }, timeoutMs);
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (b) => {
        output = (output + b).slice(-32000);
      });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}
export async function validateCandidate({ sourceRoot, outputRoot, run = null, onProgress = () => {} }) {
  const config = (await readFile(path.join(sourceRoot, 'phpunit.xml.dist'), 'utf8')).replace(
    /<!--[\s\S]*?-->/g,
    '',
  );
  const definitions = new Map();
  for (const match of config.matchAll(/<env\b([^>]+)>/g)) {
    const attributes = Object.fromEntries(
      [...match[1].matchAll(/([A-Za-z_]+)\s*=\s*(["'])(.*?)\2/g)].map((item) => [item[1], item[3]]),
    );
    if (definitions.has(attributes.name)) throw new Error('Konfigurasi tes memiliki env duplikat.');
    definitions.set(attributes.name, attributes);
  }
  if (definitions.get('DB_URL')?.value)
    throw new Error('DB_URL pada konfigurasi tes harus kosong.');
  if (/<server\b[^>]*\bname\s*=\s*["'](?:DB_[A-Z_]+|APP_ENV|LARAVEL_STORAGE_PATH|APP_CONFIG_CACHE)["']/i.test(config))
    throw new Error('Override server pada konfigurasi database tes ditolak. Gunakan env terisolasi.');
  for (const name of ['DB_PASSWORD', 'LARAVEL_STORAGE_PATH', 'APP_CONFIG_CACHE', 'VIEW_COMPILED_PATH', 'APP_ROUTES_CACHE']) {
    if (definitions.has(name)) throw new Error(`${name} dikelola otomatis oleh runtime tes; hapus override dari phpunit.xml.dist.`);
  }
  for (const [name, value] of [
    ['APP_ENV', 'testing'],
    ['DB_CONNECTION', 'mysql'],
    ['DB_HOST', '127.0.0.1'],
    ['DB_PORT', '13308'],
    ['DB_DATABASE', 'celms_auth_test'],
    ['DB_USERNAME', 'celms_local_user'],
  ]) {
    const definition = definitions.get(name);
    if (definition?.value !== value || definition?.force !== 'true')
      throw new Error(
        'Validasi membutuhkan konfigurasi MySQL tes terisolasi di 127.0.0.1:13308/celms_auth_test.',
      );
  }
  const before = await inventory(sourceRoot),
    inputsDigest = await verificationInputs(sourceRoot),
    startedAt = new Date().toISOString();
  const env = {
    ...process.env,
    NO_COLOR: '1',
    APP_ENV: 'testing',
    DB_CONNECTION: 'mysql',
    DB_HOST: '127.0.0.1',
    DB_PORT: '13308',
    DB_DATABASE: 'celms_auth_test',
    DB_USERNAME: 'celms_local_user',
    DB_URL: '',
    DB_SOCKET: '',
    BCRYPT_ROUNDS: '4',
  };
  if (process.platform === 'win32') {
    const executablePath = process.env.Path || process.env.PATH || '';
    delete env.Path;
    delete env.PATH;
    env.Path = executablePath + ';C:\\Program Files\\Git\\usr\\bin';
  }
  if (!run) {
    const managed = await ensureTestDatabase(onProgress);
    Object.assign(env, {
      DB_PASSWORD: managed.password,
      LARAVEL_STORAGE_PATH: managed.storage,
      VIEW_COMPILED_PATH: path.join(managed.storage, 'framework/views'),
      APP_CONFIG_CACHE: path.join(managed.storage, 'bootstrap/cache/config.php'),
      APP_ROUTES_CACHE: path.join(managed.storage, 'bootstrap/cache/routes.php'),
      CACHE_STORE: 'array', SESSION_DRIVER: 'array',
    });
    onProgress('Memeriksa koneksi dan identitas database tes…');
    const php =
      'require "vendor/autoload.php"; $app = require "bootstrap/app.php"; $app->make(Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap(); $c = config("database.connections.mysql"); if (config("database.default") !== "mysql" || $c["host"] !== "127.0.0.1" || (string) $c["port"] !== "13308" || $c["database"] !== "celms_auth_test" || !empty($c["url"]) || !empty($c["unix_socket"]) || storage_path() !== getenv("LARAVEL_STORAGE_PATH")) {fwrite(STDERR,"Database atau storage tes tidak terisolasi.");exit(1);} echo Illuminate\\Support\\Facades\\DB::selectOne("SELECT DATABASE() AS name")->name;';
    const probe = await executePhp(sourceRoot, ['-r', php], env, 90000, 'Pemeriksaan koneksi dan storage tes');
    await writeFile(path.join(managed.root, 'preflight.log'), `exit=${probe.code}\n${probe.output.replaceAll(managed.password, '[REDACTED]')}`, { mode: 0o600 });
    if (probe.code !== 0 || probe.output.trim() !== 'celms_auth_test')
      throw new Error('Koneksi database tes gagal setelah MySQL dinyalakan. Database wajib 127.0.0.1:13308/celms_auth_test; periksa konfigurasi tes dan cache.');
    onProgress('Menyiapkan skema database tes; penggunaan pertama dapat memerlukan beberapa menit…');
    const migrationPhp = 'require "vendor/autoload.php"; $app = require "bootstrap/app.php"; $app->make(Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap(); $c=config("database.connections.mysql"); if ($c["database"]!=="celms_auth_test" || (string)$c["port"]!=="13308" || $c["host"]!=="127.0.0.1" || !empty($c["url"])) {exit(1);} try {$code=Illuminate\\Support\\Facades\\Artisan::call("migrate", ["--force"=>true, "--no-interaction"=>true]); echo Illuminate\\Support\\Facades\\Artisan::output(); exit($code);} catch (Throwable $e) {fwrite(STDERR,get_class($e).": ".$e->getMessage());exit(1);}';
    const preparation = await executePhp(sourceRoot, ['-d', 'memory_limit=512M', '-r', migrationPhp], env, 15 * 60 * 1000, 'Persiapan skema database tes');
    await writeFile(path.join(managed.root, 'schema.log'), `exit=${preparation.code}\n${preparation.output.replaceAll(managed.password, '[REDACTED]')}`, { mode: 0o600 });
    if (preparation.code !== 0) throw new Error(`Persiapan skema database tes gagal. Periksa ${path.join(managed.root, 'schema.log')}.`);
    await writeFile(path.join(managed.storage, '.installed'), 'managed-test-runtime\n', { mode: 0o600 });
    const fixturePath = path.join(managed.storage, 'app/demo/smangunlib-demo.zip');
    let sourceArchive = null;
    try { sourceArchive = await readFile(path.join(sourceRoot, 'storage/app/demo/smangunlib-demo.zip')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const generatorDigest = sourceArchive ? createHash('sha256').update(sourceArchive).digest('hex') : createHash('sha256')
      .update(await readFile(path.join(sourceRoot, 'app/Console/Commands/DemoDataGenerator.php')))
      .update(await readFile(path.join(sourceRoot, 'composer.lock'))).digest('hex');
    let fixtureCurrent = false;
    try {
      fixtureCurrent = (await readFile(path.join(managed.root, 'demo-generator.sha256'), 'utf8')).trim() === generatorDigest
        && (await lstat(fixturePath)).isFile();
    } catch {}
    if (!fixtureCurrent) {
      onProgress('Menyiapkan paket demo fiktif untuk fixture pengujian…');
      await mkdir(path.dirname(fixturePath), { recursive: true });
      if (sourceArchive) {
        await writeFile(fixturePath, sourceArchive, { mode: 0o600 });
      } else {
        const fixture = await executePhp(sourceRoot, ['-d', 'memory_limit=512M', 'artisan', 'demo:package', '--books=50', '--loans=10', '--no-interaction'], env, 120000, 'Persiapan fixture demo');
        if (fixture.code !== 0) throw new Error('Paket fixture demo tidak dapat dibuat di storage tes. Periksa command demo:package.');
      }
      await writeFile(path.join(managed.root, 'demo-generator.sha256'), generatorDigest, { mode: 0o600 });
    }
    onProgress('Menjalankan test suite pada MySQL tes terisolasi…');
  }
  const result = await (run
    ? run()
    : executePhp(
        sourceRoot,
        [
          '-d',
          'memory_limit=512M',
          'vendor/bin/phpunit',
          '--configuration',
          'phpunit.xml.dist',
          '--colors=never',
          '--do-not-cache-result',
        ],
        env,
        15 * 60 * 1000,
      ));
  const after = await inventory(sourceRoot),
    inputsAfter = await verificationInputs(sourceRoot);
  const changed = before.digest !== after.digest || inputsDigest !== inputsAfter;
  const evidence = {
    candidateDigest: before.digest,
    inputsDigest,
    startedAt,
    finishedAt: new Date().toISOString(),
    status: result.code === 0 && !changed ? 'passed' : 'failed',
    exitCode: result.code,
    sourceChanged: changed,
    summary:
      result.output.match(/(?:Tests:.*|OK \([^\n]+|Time:.*)/g)?.join('\n') ||
      'Tidak ada ringkasan tes.',
    memoryLimit: '512M',
  };
  await mkdir(outputRoot, { recursive: true });
  const safeOutput = env.DB_PASSWORD ? result.output.replaceAll(env.DB_PASSWORD, '[REDACTED]') : result.output;
  await writeFile(path.join(outputRoot, before.digest + '.log'), safeOutput, { mode: 0o600 });
  await writeFile(
    path.join(outputRoot, before.digest + '.json'),
    JSON.stringify(evidence, null, 2) + '\n',
  );
  return evidence;
}
