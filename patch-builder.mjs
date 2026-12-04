import { validationEvidence } from './patch-validation.mjs';
import { createHash, createPrivateKey, createPublicKey, sign, constants } from 'node:crypto';
import { mkdir, readdir, lstat, readFile, writeFile, realpath, rm, rename } from 'node:fs/promises';
import path from 'node:path';

export const ROOTS = ['app', 'bootstrap', 'config', 'database', 'public', 'resources', 'routes'];
const BLOCKED = [
  'app/Services/InstallerService.php',
  'app/Http/Controllers/InstallerController.php',
  'routes/installer.php',
  'app/Http/Middleware/RedirectIfInstalled.php',
  'app/Http/Middleware/CheckIfInstalled.php',
  'public/installer-bootstrap.php',
];
const HASH = /^[a-f0-9]{64}$/;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
export const hash = (value) => createHash('sha256').update(value).digest('hex');
export function canonicalJson(value) {
  const ordered = (item) =>
    Array.isArray(item)
      ? item.map(ordered)
      : item && typeof item === 'object'
        ? Object.fromEntries(
            Object.keys(item)
              .sort()
              .map((key) => [key, ordered(item[key])]),
          )
        : item;
  return JSON.stringify(ordered(value)).replace(
    /[\u0080-\uffff]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}
function id(value) {
  if (!ID.test(value || '')) throw new Error('ID tidak valid.');
  return value;
}
function safePath(value) {
  return (
    typeof value === 'string' &&
    /^[A-Za-z0-9_./@ -]+$/.test(value) &&
    !value.split('/').some((p) => !p || p === '.' || p === '..' || p.startsWith('.')) &&
    ROOTS.includes(value.split('/')[0])
  );
}
function ignored(p) {
  return (
    p === 'public/php.ini' ||
    p === 'public/user.ini' ||
    p === 'bootstrap/cache' ||
    p.startsWith('bootstrap/cache/') ||
    p === 'public/storage' ||
    p.startsWith('public/storage/')
  );
}
function forbidden(p) {
  return (
    BLOCKED.some((b) => p.startsWith(b)) ||
    /\.(pem|key|p12|pfx|sql|sqlite|log|zip|tar|gz|bak)$/i.test(p)
  );
}
export async function inventory(root) {
  root = await realpath(root);
  const files = {};
  let bytes = 0;
  async function visit(relative) {
    if (ignored(relative)) return;
    const target = path.join(root, relative);
    let info;
    try {
      info = await lstat(target);
    } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    }
    if (info.isSymbolicLink()) throw new Error('Symlink tidak didukung: ' + relative);
    if (info.isDirectory()) {
      for (const item of (await readdir(target)).sort()) {
        if (item.startsWith('.')) continue;
        await visit(relative + '/' + item);
      }
      return;
    }
    if (!info.isFile()) throw new Error('Berkas bukan file biasa: ' + relative);
    if (!safePath(relative)) throw new Error('Path tidak didukung: ' + relative);
    if (forbidden(relative) && !BLOCKED.some((b) => relative.startsWith(b)))
      throw new Error('Berkas terlarang di area kode: ' + relative);
    bytes += info.size;
    if (bytes > 200 * 1024 * 1024 || Object.keys(files).length >= 4997)
      throw new Error('Batas ukuran/jumlah berkas terlampaui.');
    files[relative] = hash(await readFile(target));
  }
  for (const dir of ROOTS) await visit(dir);
  const dependencies = {};
  for (const name of ['composer.json', 'composer.lock']) {
    try {
      const info = await lstat(path.join(root, name));
      if (info.isSymbolicLink()) throw new Error('Symlink dependensi ditolak.');
      dependencies[name] = hash(await readFile(path.join(root, name)));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      dependencies[name] = null;
    }
  }
  return {
    files,
    dependencies,
    digest: hash(canonicalJson({ files, dependencies })),
  };
}
export async function captureBaseline({
  sourceRoot,
  outputRoot,
  id: baselineId,
  version,
  origin = 'local snapshot',
  evidence = null,
}) {
  id(baselineId);
  if (!/^\d+\.\d+\.\d+$/.test(version || '')) throw new Error('Versi baseline harus x.y.z.');
  const sourceResolved = await realpath(sourceRoot);
  if (
    path.resolve(outputRoot).startsWith(sourceResolved + path.sep) ||
    path.resolve(outputRoot) === sourceResolved
  )
    throw new Error('Output snapshot harus di luar source project.');
  const current = await inventory(sourceRoot);
  if (!Object.keys(current.files).length) throw new Error('Baseline kosong.');
  const target = path.resolve(outputRoot, baselineId);
  await mkdir(outputRoot, { recursive: true });
  await mkdir(target);
  try {
    for (const relative of Object.keys(current.files)) {
      const dest = path.join(target, 'application', relative);
      await mkdir(path.dirname(dest), { recursive: true });
      const bytes = await readFile(path.join(sourceRoot, relative));
      if (hash(bytes) !== current.files[relative])
        throw new Error('Sumber berubah selama snapshot.');
      await writeFile(dest, bytes, { flag: 'wx' });
    }
    if ((await inventory(sourceRoot)).digest !== current.digest)
      throw new Error('Sumber berubah selama snapshot.');
    const baseline = {
      schema: 1,
      id: baselineId,
      version,
      origin,
      evidence,
      createdAt: new Date().toISOString(),
      ...current,
    };
    await writeFile(path.join(target, 'baseline.json'), JSON.stringify(baseline, null, 2) + '\n', {
      flag: 'wx',
    });
    return { ...baseline, path: target };
  } catch (e) {
    await rm(target, { recursive: true, force: true });
    throw e;
  }
}
export async function loadBaseline(root, baselineId) {
  id(baselineId);
  const target = path.resolve(root, baselineId);
  const value = JSON.parse(await readFile(path.join(target, 'baseline.json'), 'utf8'));
  if (
    value.id !== baselineId ||
    value.schema !== 1 ||
    hash(canonicalJson({ files: value.files, dependencies: value.dependencies })) !== value.digest
  )
    throw new Error('Manifest baseline tidak valid.');
  for (const [p, h] of Object.entries(value.files)) {
    if (!safePath(p) || !HASH.test(h)) throw new Error('Path/hash baseline tidak valid.');
    if (hash(await readFile(path.join(target, 'application', p))) !== h)
      throw new Error('Snapshot baseline berubah: ' + p);
  }
  return { ...value, path: target };
}
export async function inspectPatch({ sourceRoot, baseline }) {
  const current = await inventory(sourceRoot);
  const changed = [];
  const deleted = [];
  const blocked = [];
  for (const [p, h] of Object.entries(current.files)) {
    if (baseline.files[p] === h) continue;
    const item = {
      path: p,
      action: baseline.files[p] ? 'ubah' : 'tambah',
      before: baseline.files[p] ?? null,
      after: h,
    };
    changed.push(item);
    if (forbidden(p)) blocked.push(p);
  }
  for (const p of Object.keys(baseline.files))
    if (!Object.hasOwn(current.files, p)) deleted.push(p);
  const dependenciesChanged =
    canonicalJson(current.dependencies) !== canonicalJson(baseline.dependencies);
  const errors = [];
  const migrationFiles = changed
    .filter((file) => file.path.startsWith('database/migrations/'))
    .map((file) => file.path);
  if (
    baseline.evidence &&
    (!baseline.evidence.baselineVerification ||
      !baseline.evidence.persistentVersion ||
      !baseline.evidence.keyConfigured)
  )
    errors.push(
      'Hosting membutuhkan bootstrap updater dan konfigurasi public key. Ambil baseline baru sesudah pemasangan.',
    );
  if (dependenciesChanged) errors.push('Perubahan dependensi Composer membutuhkan rilis penuh.');
  if (deleted.length) errors.push('Operasi hapus/rename belum didukung.');
  if (blocked.length) errors.push('File terlarang berubah: ' + blocked.join(', '));
  if (!changed.length) errors.push('Tidak ada perubahan kode.');
  for (const migration of migrationFiles) {
    const file = changed.find((item) => item.path === migration);
    if (file.before !== null) {
      errors.push('Migrasi yang sudah ada tidak boleh diubah: ' + migration);
    }
    if (!/^database\/migrations\/\d{4}_\d{2}_\d{2}_\d{6}_[A-Za-z0-9_]+\.php$/.test(migration)) {
      errors.push('Nama file migrasi Laravel tidak valid: ' + migration);
    }
  }
  return {
    baselineId: baseline.id,
    baselineVersion: baseline.version,
    baselineOrigin: baseline.origin,
    baselineDigest: baseline.digest,
    candidateDigest: current.digest,
    changed,
    deleted,
    blocked,
    dependenciesChanged,
    migrations: migrationFiles.length > 0,
    migrationFiles,
    errors,
    ready: !errors.length,
    current,
    tests: {
      status: 'not_verified',
      detail: 'Kandidat ini belum memiliki hasil tes yang terikat pada hash snapshot.',
    },
  };
}
function crc32(buffer) {
  let n = 0xffffffff;
  for (const byte of buffer) {
    n ^= byte;
    for (let k = 0; k < 8; k++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  }
  return (n ^ 0xffffffff) >>> 0;
}
export function zipEntries(entries) {
  const local = [],
    central = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const n = Buffer.from(name),
      b = Buffer.from(content),
      crc = crc32(b);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x800, 6);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(b.length, 18);
    h.writeUInt32LE(b.length, 22);
    h.writeUInt16LE(n.length, 26);
    local.push(h, n, b);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x800, 8);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(b.length, 20);
    c.writeUInt32LE(b.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += h.length + n.length + b.length;
  }
  const directory = Buffer.concat(central),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}
export async function buildPatch({
  sourceRoot,
  baseline,
  version,
  description = '',
  privateKeyPath,
  outputRoot,
  expectedDigest = null,
  evidenceRoot = null,
  requireTests = false,
}) {
  if (
    !/^\d+\.\d+\.\d+$/.test(version || '') ||
    version.split('.').some((v, i) => Number(v) > Number.MAX_SAFE_INTEGER)
  )
    throw new Error('Versi tujuan harus x.y.z.');
  const a = version.split('.').map(Number),
    b = baseline.version.split('.').map(Number);
  let newer = false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) {
      newer = a[i] > b[i];
      break;
    }
  }
  if (!newer) throw new Error('Versi tujuan harus lebih baru.');
  const report = await inspectPatch({ sourceRoot, baseline });
  if (!report.ready) throw new Error(report.errors.join(' '));
  if (expectedDigest && expectedDigest !== report.candidateDigest)
    throw new Error('Sumber berubah sejak preview. Periksa ulang.');
  const evidence = evidenceRoot
    ? await validationEvidence(evidenceRoot, report.candidateDigest, sourceRoot)
    : null;
  if (evidence?.status === 'passed') report.tests = evidence;
  if (requireTests && report.tests.status !== 'passed')
    throw new Error('Validasi tes kandidat harus lolos sebelum membuat ZIP.');
  const key = createPrivateKey(await readFile(privateKeyPath));
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048)
    throw new Error('Private key RSA minimal 2048 bit diperlukan.');
  if (
    baseline.evidence?.keyFingerprint &&
    hash(createPublicKey(key).export({ type: 'spki', format: 'der' })) !==
      baseline.evidence.keyFingerprint
  ) {
    throw new Error('Private key lokal tidak cocok dengan public key hosting.');
  }
  const keyReal = await realpath(privateKeyPath),
    sourceReal = await realpath(sourceRoot);
  if (keyReal === sourceReal || keyReal.startsWith(sourceReal + path.sep))
    throw new Error('Private key harus di luar source project.');
  const entries = [];
  for (const f of report.changed) {
    const bytes = await readFile(path.join(sourceRoot, f.path));
    if (hash(bytes) !== f.after) throw new Error('Sumber berubah selama build.');
    entries.push([f.path, bytes]);
  }
  if ((await inventory(sourceRoot)).digest !== report.candidateDigest)
    throw new Error('Sumber berubah selama build.');
  const manifest = {
    format_version: 2,
    name: 'SMANGUNLIB',
    version,
    previous_version: baseline.version,
    description: String(description).slice(0, 2000),
    requires_php: '>=8.3',
    migrations: report.migrations,
    baseline_id: baseline.id,
    baseline_sha256: hash(canonicalJson(baseline.files)),
    baseline_files: baseline.files,
    baseline_dependencies: baseline.dependencies,
    candidate_sha256: report.candidateDigest,
    files: Object.fromEntries(report.changed.map((f) => [f.path, f.after])),
    before: Object.fromEntries(report.changed.map((f) => [f.path, f.before])),
  };
  const signature = sign('sha256', Buffer.from(canonicalJson(manifest)), {
    key,
    padding: constants.RSA_PKCS1_PADDING,
  }).toString('base64');
  const bytes = zipEntries([
    ['update.json', Buffer.from(JSON.stringify({ ...manifest, signature }))],
    ...entries,
  ]);
  if (bytes.length > 50 * 1024 * 1024) throw new Error('Paket melebihi 50 MB.');
  await mkdir(outputRoot, { recursive: true });
  const packageId = 'patch-' + version.replaceAll('.', '-') + '-' + hash(bytes).slice(0, 12);
  const target = path.resolve(outputRoot, packageId);
  await mkdir(target);
  const zipPath = path.join(target, packageId + '.zip');
  try {
    await writeFile(zipPath, bytes, { flag: 'wx' });
    const summary = {
      id: packageId,
      version,
      previousVersion: baseline.version,
      baselineId: baseline.id,
      candidateDigest: report.candidateDigest,
      sha256: hash(bytes),
      bytes: bytes.length,
      fileCount: entries.length,
      migrations: report.migrations,
      migrationFiles: report.migrationFiles,
      createdAt: new Date().toISOString(),
      status: 'built_not_installed',
      tests: report.tests,
    };
    await writeFile(path.join(target, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
    await writeFile(zipPath + '.sha256', summary.sha256 + '  ' + path.basename(zipPath) + '\n');
    const stateRoot = path.join(sourceRoot, 'storage', 'app');
    await mkdir(stateRoot, { recursive: true });
    const statePath = path.join(stateRoot, 'installed-release.json');
    const temporaryState = statePath + '.' + packageId + '.tmp';
    try {
      await writeFile(temporaryState, JSON.stringify({
        version, build: report.candidateDigest, released_at: summary.createdAt,
        source: 'local_patch_build', package_id: packageId,
      }, null, 2) + '\n', { flag: 'wx' });
      await rename(temporaryState, statePath);
    } finally {
      await rm(temporaryState, { force: true });
    }
    return { ...summary, zipPath, manifest, signature };
  } catch (e) {
    await rm(target, { recursive: true, force: true });
    throw e;
  }
}
