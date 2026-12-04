import { createPublicKey } from 'node:crypto';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { ROOTS, captureBaseline, hash } from './patch-builder.mjs';

export async function captureHostingBaseline({
  config,
  releaseRoot,
  baselineRoot,
  id,
  fetchImpl = fetch,
  onProgress = () => {},
}) {
  if (!config?.host || !config?.token || !config?.user || !config?.appRoot)
    throw new Error('Konfigurasi cPanel belum lengkap.');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id || '')) throw new Error('ID tidak valid.');
  const headers = { Authorization: `cpanel ${config.user}:${config.token}` };
  async function call(endpoint, params, optional = false) {
    const u = new URL('/execute/' + endpoint, config.host);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    const r = await fetchImpl(u, {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error('Pembacaan cPanel gagal HTTP ' + r.status);
    const j = await r.json();
    if (j.status !== 1 && optional) return null;
    if (j.status !== 1) throw new Error('Pembacaan cPanel gagal: ' + endpoint);
    return j.data;
  }
  async function bytes(relative, optional = false) {
    const data = await call(
      'Fileman/get_file_content',
      {
        dir:
          config.appRoot +
          (relative.includes('/') ? '/' + relative.slice(0, relative.lastIndexOf('/')) : ''),
        file: relative.split('/').at(-1),
        from_charset: 'ISO-8859-1',
        to_charset: 'UTF-8',
        update_html_document_encoding: '0',
      },
      optional,
    );
    if (data === null && optional) return null;
    if (typeof data?.content !== 'string' || [...data.content].some((c) => c.codePointAt(0) > 255))
      throw new Error('Respons file bukan byte Latin-1 yang dapat dipulihkan: ' + relative);
    return Buffer.from(data.content, 'latin1');
  }
  async function listing() {
    const files = {};
    let count = 0;
    async function visit(relative) {
      if (relative === 'bootstrap/cache' || relative === 'public/storage') return;
      const rows = await call('Fileman/list_files', {
        dir: config.appRoot + '/' + relative,
      });
      if (!Array.isArray(rows)) throw new Error('Daftar file tidak valid.');
      for (const row of rows) {
        if (typeof row.file !== 'string' || row.file.startsWith('.')) continue;
        if (!/^[A-Za-z0-9_@ .-]+$/.test(row.file) || row.file === '..')
          throw new Error('Path hosting tidak didukung.');
        const p = relative + '/' + row.file;
        if (p === 'public/storage' || p === 'bootstrap/cache') continue;
        if (row.type === 'dir') await visit(p);
        else if (row.type === 'file') {
          if (Number(row.size) > 50 * 1024 * 1024 || ++count > 4997)
            throw new Error('Batas snapshot terlampaui.');
          files[p] = { size: Number(row.size), mtime: String(row.mtime) };
        } else throw new Error('Symlink/file khusus di area kode: ' + p);
      }
    }
    for (const dir of ROOTS) await visit(dir);
    return files;
  }
  const target = path.join(releaseRoot, id);
  await mkdir(releaseRoot, { recursive: true });
  await mkdir(target);
  const application = path.join(target, 'application');
  try {
    const before = await listing();
    const entries = Object.entries(before);
    let finished = 0;
    const queue = [...entries];
    const downloads = await Promise.allSettled(
      Array.from({ length: 4 }, async () => {
        while (queue.length) {
          const [p, info] = queue.shift();
          const value = await bytes(p);
          if (value.length !== info.size) throw new Error('Ukuran file berubah saat diunduh: ' + p);
          const dest = path.join(application, p);
          await mkdir(path.dirname(dest), { recursive: true });
          await writeFile(dest, value, { flag: 'wx' });
          if (++finished % 50 === 0) onProgress(finished, entries.length);
        }
      }),
    );
    const failure = downloads.find((r) => r.status === 'rejected');
    if (failure) throw failure.reason;
    for (const file of ['composer.json', 'composer.lock'])
      await writeFile(path.join(application, file), await bytes(file), {
        flag: 'wx',
      });
    const environment = (await bytes('.env')).toString('utf8');
    const read = (name) =>
      environment
        .match(new RegExp('^' + name + '=(.*)$', 'm'))?.[1]
        ?.trim()
        .replace(/^(["'])(.*)\1$/, '$2');
    const versionSource = (await bytes('config/version.php')).toString('utf8');
    const installedBytes = await bytes('storage/app/installed-release.json', true);
    const installed = installedBytes ? JSON.parse(installedBytes.toString('utf8')) : null;
    if (installedBytes && typeof installed?.version !== 'string') throw new Error('Identitas versi hosting tidak valid.');
    const keyFile = await bytes('storage/app/update-public.pem', true);
    const quotedKey = environment.match(/^UPDATE_PUBLIC_KEY\s*=\s*(["'])([\s\S]*?)\1/m)?.[2];
    const publicKey = (quotedKey || read('UPDATE_PUBLIC_KEY') || keyFile?.toString('utf8') || '')
      .replaceAll('\\n', '\n')
      .replaceAll('\\r', '\r');
    let keyFingerprint = null;
    try {
      keyFingerprint = hash(createPublicKey(publicKey).export({ type: 'spki', format: 'der' }));
    } catch {}
    const configuredVersion =
      installed?.version ||
      read('APP_VERSION') ||
      versionSource.match(/'app'\s*=>\s*env\('APP_VERSION',\s*'([^']+)'/)?.[1];
    const version = /^\d+\.\d+$/.test(configuredVersion || '')
      ? configuredVersion + '.0'
      : configuredVersion;
    if (!/^\d+\.\d+\.\d+$/.test(version || ''))
      throw new Error('Versi hosting tidak dapat ditentukan.');
    const after = await listing();
    if (
      JSON.stringify(Object.entries(before).sort()) !== JSON.stringify(Object.entries(after).sort())
    )
      throw new Error('File hosting berubah selama snapshot; ulangi pengambilan.');
    const service = (await bytes('app/Services/SystemUpdateService.php')).toString('utf8');
    const evidence = {
      observedAt: new Date().toISOString(),
      source: 'cPanel read-only; file size + mtime checked before/after',
      version,
      keyConfigured: !!keyFingerprint,
      keyFingerprint,
      baselineVerification: service.includes('baseline_files'),
      persistentVersion: service.includes('installed-release.json'),
      fileCount: entries.length,
      uploadLimit: read('UPDATE_MAX_PACKAGE_BYTES') || 'default',
      cacheStore: read('CACHE_STORE') || null,
    };
    await writeFile(
      path.join(target, 'hosting-evidence.json'),
      JSON.stringify(evidence, null, 2) + '\n',
    );
    const baseline = await captureBaseline({
      sourceRoot: application,
      outputRoot: baselineRoot,
      id,
      version,
      origin: 'hosting cPanel snapshot ' + evidence.observedAt,
      evidence,
    });
    return {
      id: baseline.id,
      version: baseline.version,
      digest: baseline.digest,
      fileCount: evidence.fileCount,
      evidence,
      snapshotPath: application,
    };
  } catch (error) {
    await rm(target, { recursive: true, force: true });
    throw error;
  }
}
