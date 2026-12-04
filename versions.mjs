import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const hostingUrl = 'https://perpus.smanegeri1nguntoronadi.sch.id/';

export function parseVersionDefaults(source) {
  const value = key => source.match(new RegExp(`env\\(\\s*['"]${key}['"]\\s*,\\s*['"]([^'"\\r\\n]+)['"]\\s*\\)`))?.[1] || null;
  return { version: value('APP_VERSION'), build: value('APP_BUILD'), releaseDate: value('APP_RELEASE_DATE'), verified: false, source: 'config/version.php · default kode, bukan runtime' };
}

export function compareVersions(local, hosting) {
  if (!local.verified || !hosting.verified || !local.version || !hosting.version) return { state: 'unknown', detail: 'Belum dapat dibandingkan. Kedua sisi harus memiliki versi runtime terverifikasi.' };
  if (local.version !== hosting.version || (local.build && hosting.build && local.build !== hosting.build)) return { state: 'different', detail: 'Versi atau build berbeda. Periksa rilis sebelum deploy.' };
  if (!local.build || !hosting.build) return { state: 'unknown', detail: 'Versi sama, tetapi build belum lengkap; kesamaan deployment belum dapat dipastikan.' };
  return { state: 'same', detail: 'Versi dan build yang dilaporkan sama. Ini bukan verifikasi kesamaan seluruh file.' };
}

export async function hostingVersion(fetcher = fetch) {
  const base = { url: hostingUrl, version: null, build: null, releaseDate: null, verified: false, source: 'Header HTTP hosting', checkedAt: new Date().toISOString() };
  try {
    const response = await fetcher(hostingUrl, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { Accept: 'text/html', 'User-Agent': 'CELMS-Dev-Center/1.0' } });
    await response.body?.cancel();
    const safeHeader = name => {
      const value = response.headers.get(name);
      return value && /^[a-zA-Z0-9._+ :\-/]{1,80}$/.test(value) ? value : null;
    };
    const version = response.ok ? safeHeader('x-celms-version') : null;
    return { ...base, httpStatus: response.status, version, build: response.ok ? safeHeader('x-celms-build') : null, releaseDate: response.ok ? safeHeader('x-celms-release-date') : null, verified: Boolean(version), detail: version ? 'Versi dilaporkan hosting melalui X-CELMS-Version.' : 'Hosting belum menyediakan header versi CELMS. HTTP aktif tidak berarti versi sama.' };
  } catch {
    return { ...base, httpStatus: null, detail: 'Hosting tidak dapat diperiksa: gangguan koneksi, TLS, atau batas waktu. Bukan bukti hosting mati.' };
  }
}

export function mergeHostingObservation(live, observation) {
  if (live.version || observation?.url !== hostingUrl || !observation.version || !observation.checkedAt) return live;
  return {
    ...live, version: observation.version, build: observation.build, releaseDate: observation.releaseDate,
    verified: false, source: 'cPanel · config/version.php · snapshot default kode',
    detail: `Dibaca melalui sesi cPanel pada ${observation.checkedAt}. Snapshot bukan pemantauan cPanel otomatis dan bukan versi runtime.`,
  };
}

export async function hostingInstalledVersion(config, fetcher = fetch) {
  if (!config?.host || !config?.user || !config?.token || !config?.appRoot) return null;
  try {
    const endpoint = new URL('/execute/Fileman/get_file_content', config.host);
    endpoint.searchParams.set('dir', config.appRoot.replace(/\/$/, '') + '/storage/app');
    endpoint.searchParams.set('file', 'installed-release.json');
    endpoint.searchParams.set('from_charset', 'UTF-8');
    endpoint.searchParams.set('to_charset', 'UTF-8');
    const response = await fetcher(endpoint, { headers: { Authorization: `cpanel ${config.user}:${config.token}` }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    const result = await response.json();
    if (result.status !== 1 || typeof result.data?.content !== 'string' || result.data.content.length > 8192) return null;
    const release = JSON.parse(result.data.content);
    if (!/^\d+\.\d+\.\d+$/.test(release.version || '') || (release.build != null && !/^[A-Za-z0-9._+-]{1,80}$/.test(release.build))) return null;
    return { version: release.version, build: release.build || null, releaseDate: release.installed_at || release.released_at || null,
      checkedAt: new Date().toISOString(), verified: true, source: 'Identitas rilis hosting · cPanel',
      detail: 'Identitas rilis terpasang dibaca langsung dari storage/app/installed-release.json melalui cPanel.' };
  } catch { return null; }
}

export async function versionReport(projectPath, fetcher = fetch, installedVersionReader = null) {
  let local;
  try { local = parseVersionDefaults(await readFile(path.join(projectPath, 'config/version.php'), 'utf8')); }
  catch { local = { version: null, build: null, releaseDate: null, verified: false, source: 'Penanda versi lokal tidak ditemukan' }; }
  try {
    const release = JSON.parse(await readFile(path.join(projectPath, 'storage/app/installed-release.json'), 'utf8'));
    if (!/^\d+\.\d+\.\d+$/.test(release.version || '')) throw new Error('Identitas rilis tidak valid');
    local = { version: release.version, build: release.build || null,
      releaseDate: release.released_at || release.installed_at || null,
      verified: true, source: 'Identitas rilis lokal · storage/app/installed-release.json' };
  } catch (error) {
    if (error.code !== 'ENOENT') local = { ...local, verified: false, source: 'Identitas rilis lokal tidak valid' };
  }
  let observation;
  try { observation = JSON.parse(await readFile(new URL('./hosting-observation.json', import.meta.url), 'utf8')); } catch { observation = null; }
  let live = await hostingVersion(fetcher);
  if (!live.verified && installedVersionReader) {
    try { const installed = await installedVersionReader(); if (installed) live = { ...live, ...installed }; } catch {}
  }
  const hosting = mergeHostingObservation(live, observation);
  return { local, hosting, comparison: compareVersions(local, hosting), checkedAt: new Date().toISOString() };
}
