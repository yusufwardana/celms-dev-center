import { readFile, readdir, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';

/**
 * Release Monitor v1 — read-only.
 *
 * Sumber bukti yang diizinkan:
 *   1. manifest rilis bertanda tangan hash di disk (D:/Project/celms-releases)
 *   2. penanda versi build lokal (config/version.php, dibaca sebagai teks)
 *   3. header HTTP live (X-CELMS-Version / Build / Release)
 *   4. adapter metadata cPanel (MCP WebPros) — opsional, tidak pernah menebak
 *
 * Tidak ada deploy, tulis file, migrasi, restart, atau pembacaan .env.
 */

export const MANIFEST_NAME = 'release-manifest.json';
export const MANIFEST_SCHEMA = 1;

/** Berkas yang boleh dihash untuk membandingkan build. Tidak ada .env, kunci, atau data. */
export const RELEASE_FILES = [
  'composer.json',
  'composer.lock',
  'config/version.php',
  'public/index.php',
  'routes/web.php',
];

const CHECK_STATES = new Set(['present', 'missing', 'unknown', 'error']);
const VERDICTS = new Set(['MATCH', 'DRIFT', 'UNKNOWN', 'UNREACHABLE']);
const SECRET_KEYS = ['password', 'passwd', 'secret', 'token', 'api_key', 'apikey', 'private_key', 'app_key', 'cookie', 'credential', 'authorization'];

function assertState(value) {
  if (!CHECK_STATES.has(value)) throw new Error(`status check tidak dikenal: ${value}`);
  return value;
}

function verdict(value) {
  if (!VERDICTS.has(value)) throw new Error(`verdict tidak dikenal: ${value}`);
  return value;
}

function looksSecret(key) {
  const lowered = String(key).toLowerCase();
  return SECRET_KEYS.some(word => lowered.includes(word));
}

function assertNoSecrets(value, label, depth = 0) {
  if (depth > 5) throw new Error(`${label} terlalu dalam untuk diperiksa.`);
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) return value.forEach(entry => assertNoSecrets(entry, label, depth + 1));
  if (typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (looksSecret(key)) throw new Error(`${label} menolak field yang tampak seperti rahasia.`);
      assertNoSecrets(entry, label, depth + 1);
    }
  }
}

function git(args, cwd, timeout = 8000) {
  return new Promise(resolve => {
    execFile('git', ['-C', cwd, ...args], { timeout, windowsHide: true, maxBuffer: 512 * 1024 }, (error, stdout) => {
      if (error) return resolve({ ok: false, output: String(stdout || '').trim() });
      resolve({ ok: true, output: String(stdout || '').trim() });
    });
  });
}

/** Baca default versi dari config/version.php sebagai teks. Tidak mengeksekusi PHP. */
export function parseVersionMarker(source) {
  const value = key => source.match(new RegExp(`env\\(\\s*['"]${key}['"]\\s*,\\s*['"]([^'"\\r\\n]+)['"]\\s*\\)`))?.[1] || null;
  return {
    version: value('APP_VERSION'),
    build: value('APP_BUILD'),
    releaseDate: value('APP_RELEASE_DATE'),
    source: 'config/version.php · default kode, bukan bukti runtime',
  };
}

async function hashFile(target) {
  try {
    const content = await readFile(target);
    return { sha256: createHash('sha256').update(content).digest('hex'), bytes: content.length };
  } catch (error) {
    return { sha256: null, bytes: null, reason: error.code === 'ENOENT' ? 'berkas tidak ditemukan' : 'berkas tidak dapat dibaca' };
  }
}

/** Hash allowlist berkas untuk sebuah direktori build. */
export async function fileFingerprint(rootPath, files = RELEASE_FILES) {
  const entries = [];
  for (const relative of files) {
    if (relative.includes('..') || path.isAbsolute(relative) || relative.includes('\\') || !RELEASE_FILES.includes(relative)) {
      entries.push({ path: relative, present: false, sha256: null, reason: 'di luar daftar berkas yang diizinkan' });
      continue;
    }
    const hashed = await hashFile(path.join(rootPath, relative));
    entries.push({ path: relative, present: Boolean(hashed.sha256), sha256: hashed.sha256, bytes: hashed.bytes, ...(hashed.reason ? { reason: hashed.reason } : {}) });
  }
  return entries;
}

export function fingerprintDigest(entries) {
  const usable = (entries || []).filter(entry => entry.sha256);
  if (!usable.length) return null;
  const canonical = usable.map(entry => `${entry.path}:${entry.sha256}`).sort().join('\n');
  return createHash('sha256').update(canonical).digest('hex');
}

function normalizeManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('manifest harus berupa objek');
  if (raw.schema !== MANIFEST_SCHEMA) throw new Error(`schema manifest tidak didukung: ${raw.schema}`);
  if (typeof raw.release_id !== 'string' || !/^[0-9A-Za-z._-]{4,64}$/.test(raw.release_id)) throw new Error('release_id manifest tidak valid');
  assertNoSecrets(raw, 'manifest');
  const commit = typeof raw.commit === 'string' && /^[0-9a-f]{7,40}$/.test(raw.commit) ? raw.commit : null;
  return {
    schema: raw.schema,
    releaseId: raw.release_id,
    version: typeof raw.version === 'string' ? raw.version : null,
    build: typeof raw.build === 'string' ? raw.build : null,
    releaseDate: typeof raw.release_date === 'string' ? raw.release_date : null,
    commit,
    approved: raw.approved === true,
    approvedAt: typeof raw.approved_at === 'string' ? raw.approved_at : null,
    approvedBy: typeof raw.approved_by === 'string' ? raw.approved_by : null,
    artifact: raw.artifact && typeof raw.artifact === 'object' ? {
      name: typeof raw.artifact.name === 'string' ? raw.artifact.name : null,
      bytes: Number.isInteger(raw.artifact.bytes) ? raw.artifact.bytes : null,
      sha256: typeof raw.artifact.sha256 === 'string' && /^[0-9a-f]{64}$/.test(raw.artifact.sha256) ? raw.artifact.sha256 : null,
    } : null,
    files: Array.isArray(raw.files) ? raw.files.filter(entry => entry && typeof entry.path === 'string').map(entry => ({
      path: entry.path,
      sha256: typeof entry.sha256 === 'string' ? entry.sha256 : null,
      bytes: Number.isInteger(entry.bytes) ? entry.bytes : null,
    })) : [],
    note: typeof raw.note === 'string' ? raw.note.slice(0, 400) : null,
  };
}

/** Baca satu manifest rilis. Tidak pernah melempar. */
export async function readManifest(releaseDir) {
  const target = path.join(releaseDir, MANIFEST_NAME);
  let source;
  try {
    source = await readFile(target, 'utf8');
  } catch (error) {
    return {
      status: error.code === 'ENOENT' ? 'missing' : 'error',
      path: target,
      manifest: null,
      reason: error.code === 'ENOENT' ? 'manifest rilis belum ada' : 'manifest tidak dapat dibaca',
    };
  }
  try {
    const manifest = normalizeManifest(JSON.parse(source));
    return { status: 'present', path: target, manifest, reason: null };
  } catch (error) {
    return { status: 'invalid', path: target, manifest: null, reason: error.message };
  }
}

/** Daftar rilis di disk, terbaru dulu berdasarkan nama direktori. */
export async function listReleases(releasesRoot) {
  let names;
  try {
    names = (await readdir(releasesRoot, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name);
  } catch (error) {
    return { status: error.code === 'ENOENT' ? 'missing' : 'error', root: releasesRoot, releases: [], reason: error.code === 'ENOENT' ? 'direktori rilis tidak ada' : 'direktori rilis tidak dapat dibaca' };
  }
  const releases = [];
  for (const name of names.sort().reverse()) {
    const dir = path.join(releasesRoot, name);
    const manifest = await readManifest(dir);
    releases.push({
      releaseId: name,
      path: dir,
      manifestStatus: assertState(manifest.status === 'present' ? 'present' : manifest.status === 'missing' ? 'missing' : 'error'),
      manifest: manifest.manifest,
      reason: manifest.reason,
    });
  }
  return { status: 'present', root: releasesRoot, releases, reason: null };
}

/** Rilis terakhir yang disetujui. Tanpa tanda approved, hasilnya unknown — bukan tebakan. */
export async function latestApprovedRelease(releasesRoot) {
  const listing = await listReleases(releasesRoot);
  if (listing.status !== 'present') return { status: 'unknown', release: null, detail: listing.reason, releases: listing.releases || [] };
  const approved = listing.releases
    .filter(item => item.manifestStatus === 'present' && item.manifest?.approved)
    .sort((a, b) => String(b.manifest.approvedAt || '').localeCompare(String(a.manifest.approvedAt || '')));
  if (!approved.length) {
    return {
      status: 'unknown',
      release: null,
      releases: listing.releases,
      detail: listing.releases.some(item => item.manifestStatus === 'present')
        ? 'Manifest ada, tetapi tidak ada yang bertanda approved.'
        : 'Belum ada manifest rilis. Versi "approved" tidak dapat dibuktikan.',
    };
  }
  return { status: 'present', release: approved[0], releases: listing.releases, detail: `Rilis disetujui: ${approved[0].releaseId}.` };
}

/** Keadaan build lokal: penanda versi + git. */
export async function localDeployment(projectRoot) {
  let marker;
  try {
    marker = parseVersionMarker(await readFile(path.join(projectRoot, 'config/version.php'), 'utf8'));
  } catch {
    marker = { version: null, build: null, releaseDate: null, source: 'config/version.php tidak dapat dibaca' };
  }
  const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD'], projectRoot);
  const head = await git(['rev-parse', '--short', 'HEAD'], projectRoot);
  const dirty = await git(['status', '--porcelain'], projectRoot);
  const fingerprint = await fileFingerprint(projectRoot);
  return {
    status: marker.version ? 'present' : 'unknown',
    root: projectRoot,
    version: marker.version,
    build: marker.build,
    releaseDate: marker.releaseDate,
    source: marker.source,
    runtimeVerified: false,
    git: {
      available: branch.ok && head.ok,
      branch: branch.ok ? branch.output : null,
      commit: head.ok ? head.output : null,
      dirty: dirty.ok ? dirty.output.split(/\r?\n/).filter(Boolean).length : null,
    },
    fingerprint,
    fingerprintDigest: fingerprintDigest(fingerprint),
  };
}

const HEADER_PATTERN = /^[A-Za-z0-9._+ :\-/]{1,80}$/;

/** Baca penanda rilis dari header HTTP live. HTTP 200 tanpa header tetap UNVERIFIED. */
export async function liveDeployment(url, fetcher = fetch, timeoutMs = 8000) {
  const base = { url, version: null, build: null, releaseId: null, httpStatus: null, verified: false, source: 'Header HTTP live', checkedAt: new Date().toISOString() };
  try {
    const response = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'text/html', 'User-Agent': 'CELMS-Release-Monitor/1.0' } });
    await response.body?.cancel();
    const header = name => {
      const value = response.headers.get(name);
      return value && HEADER_PATTERN.test(value) ? value : null;
    };
    const version = response.ok ? header('x-celms-version') : null;
    const build = response.ok ? header('x-celms-build') : null;
    const releaseId = response.ok ? header('x-celms-release') : null;
    return {
      ...base,
      httpStatus: response.status,
      version,
      build,
      releaseId,
      verified: Boolean(version),
      status: response.ok ? 'present' : 'error',
      detail: version
        ? 'Versi dilaporkan hosting melalui header X-CELMS-Version.'
        : 'Hosting tidak menyediakan header versi CELMS. HTTP aktif tidak membuktikan versi deployed.',
    };
  } catch (error) {
    return {
      ...base,
      status: 'unreachable',
      detail: `Hosting tidak dapat diperiksa: ${error?.name === 'TimeoutError' ? 'batas waktu' : 'gangguan koneksi atau TLS'}. Bukan bukti hosting mati.`,
    };
  }
}

/**
 * Bandingkan manifest approved dengan kondisi lokal dan live.
 * Aturan: tanpa bukti di satu sisi, verdict UNKNOWN/UNREACHABLE — bukan MATCH.
 */
export function compareDeployments({ approved, local, live, cpanel = null }) {
  const liveFiles = Array.isArray(cpanel?.evidence?.files) ? cpanel.evidence.files : [];
  if (!approved?.manifest) {
    // Tanpa manifest approved, satu-satunya perbandingan sah adalah lokal vs bukti berkas live.
    const localFiles = new Map((local?.fingerprint || []).filter(entry => entry.sha256).map(entry => [entry.path, entry.sha256]));
    const dimensions = liveFiles
      .filter(entry => entry.path && entry.sha256 && localFiles.has(entry.path))
      .map(entry => ({
        id: `local-live:${entry.path}`,
        label: `Lokal vs live ${entry.path}`,
        expected: localFiles.get(entry.path),
        actual: entry.sha256,
        verdict: verdict(localFiles.get(entry.path) === entry.sha256 ? 'MATCH' : 'DRIFT'),
        note: null,
      }));
    if (!dimensions.length) {
      return {
        updateAvailable: 'UNKNOWN',
        mismatch: 'UNKNOWN',
        drift: 'UNKNOWN',
        detail: 'Tidak ada manifest rilis bertanda approved; perbandingan tidak dapat dilakukan.',
        dimensions: [],
      };
    }
    const driftVerdict = dimensions.some(entry => entry.verdict === 'DRIFT') ? 'DRIFT' : 'MATCH';
    return {
      updateAvailable: 'UNKNOWN',
      // FILE DRIFT != RELEASE MISMATCH. Tanpa manifest approved + identitas deployment
      // terverifikasi, mismatch tidak boleh diisi dari perbandingan hash saja.
      mismatch: 'UNKNOWN',
      drift: driftVerdict,
      releaseIdentity: 'UNVERIFIED',
      detail: `Tanpa manifest approved dan identitas deployment terverifikasi, release mismatch = UNKNOWN. Perbandingan lokal vs berkas live (${dimensions.length} berkas allowlist, bukti cPanel): ${driftVerdict}.`,
      dimensions,
    };
  }
  const manifest = approved.manifest;
  const dimensions = [];
  const push = (id, label, expected, actual, state, note = null) => dimensions.push({ id, label, expected, actual, verdict: verdict(state), note });

  push('version', 'Versi aplikasi', manifest.version, local?.version, manifest.version && local?.version ? (manifest.version === local.version ? 'MATCH' : 'DRIFT') : 'UNKNOWN');
  push('build', 'Build', manifest.build, local?.build, manifest.build && local?.build ? (manifest.build === local.build ? 'MATCH' : 'DRIFT') : 'UNKNOWN');
  push('commit', 'Commit build', manifest.commit, local?.git?.commit, manifest.commit && local?.git?.commit ? (local.git.commit.startsWith(manifest.commit) || manifest.commit.startsWith(local.git.commit) ? 'MATCH' : 'DRIFT') : 'UNKNOWN');

  const manifestDigest = fingerprintDigest(manifest.files);
  push('fingerprint', 'Fingerprint berkas build', manifestDigest, local?.fingerprintDigest ?? null, manifestDigest && local?.fingerprintDigest ? (manifestDigest === local.fingerprintDigest ? 'MATCH' : 'DRIFT') : 'UNKNOWN');

  push('live-version', 'Versi live (header)', manifest.version, live?.verified ? live.version : null, live?.verified && live?.version ? (manifest.version === live.version ? 'MATCH' : 'DRIFT') : (live?.status === 'unreachable' ? 'UNREACHABLE' : 'UNKNOWN'), live?.verified ? null : 'Hosting tidak melaporkan versi; identitas release live UNVERIFIED.');

  // Bukti berkas live dari adapter cPanel: hash per berkas allowlist.
  if (liveFiles.length) {
    const manifestFiles = new Map((manifest.files || []).filter(entry => entry.sha256).map(entry => [entry.path, entry.sha256]));
    liveFiles.forEach(entry => {
      if (!entry?.path || !entry?.sha256 || !RELEASE_FILES.includes(entry.path)) return;
      const expected = manifestFiles.get(entry.path) || null;
      push(
        `live-file:${entry.path}`,
        `Berkas live ${entry.path}`,
        expected,
        entry.sha256,
        expected ? (expected === entry.sha256 ? 'MATCH' : 'DRIFT') : 'UNKNOWN',
        expected ? null : 'Manifest approved tidak memuat hash berkas ini.',
      );
    });
  }

  const considered = dimensions.filter(entry => entry.verdict === 'MATCH' || entry.verdict === 'DRIFT');
  const localMatch = considered.filter(entry => !entry.id.startsWith('live-'));
  const localDrift = localMatch.some(entry => entry.verdict === 'DRIFT');

  const updateAvailable = localMatch.length === 0 ? 'UNKNOWN' : (localDrift ? 'DRIFT' : 'MATCH');
  const mismatch = dimensions.some(entry => entry.verdict === 'DRIFT') ? 'DRIFT' : (considered.length === 0 ? 'UNKNOWN' : 'MATCH');
  const liveConsidered = considered.filter(entry => entry.id.startsWith('live-'));
  const liveVerified = Boolean(live?.verified) || liveFiles.length > 0;
  const drift = liveConsidered.length === 0
    ? 'UNKNOWN'
    : (liveConsidered.some(entry => entry.verdict === 'DRIFT') ? 'DRIFT' : 'MATCH');

  return {
    updateAvailable,
    mismatch,
    drift,
    detail: localDrift
      ? 'Build lokal berbeda dari manifest rilis approved. Periksa sebelum deploy.'
      : (liveVerified
        ? `Manifest, build lokal, dan bukti live dibandingkan. ${live?.verified ? 'Header versi tersedia.' : 'Header versi tidak ada; bukti live berasal dari hash berkas cPanel.'}`
        : 'Build lokal cocok dengan manifest, tetapi versi live belum terbukti (tanpa header atau konektor). Status live UNVERIFIED.'),
    dimensions,
  };
}

/**
 * Adapter cPanel/MCP. Provider harus mengembalikan { status, detail, evidence }.
 * Kegagalan provider menjadi `blocked`, tidak pernah menjadi status palsu.
 */
export async function collectCpanelEvidence(provider) {
  if (typeof provider !== 'function') {
    return { status: 'blocked', detail: 'Konektor cPanel/MCP belum dikonfigurasi untuk proses ini.', evidence: null };
  }
  try {
    const result = await provider();
    return {
      status: result?.status === 'present' ? 'present' : 'blocked',
      detail: typeof result?.detail === 'string' ? result.detail : 'Konektor tidak memberi keterangan.',
      evidence: result?.evidence ?? null,
    };
  } catch (error) {
    return { status: 'error', detail: `Konektor cPanel gagal: ${error?.message || 'alasan tidak tersedia'}.`, evidence: null };
  }
}

/**
 * Provider bukti cPanel dari berkas observasi (adapter snapshot Hermes → Dev Center).
 * Berkas ini ditulis manual oleh Hermes setelah sesi cPanel read-only; isinya tidak
 * boleh memuat kredensial. Berkas hilang atau basi tetap `blocked`.
 */
export function fileCpanelEvidenceProvider(observationPath, { maxAgeMinutes = 30, now = () => new Date() } = {}) {
  return async () => {
    let raw;
    try {
      raw = JSON.parse(await readFile(observationPath, 'utf8'));
    } catch (error) {
      return {
        status: 'blocked',
        detail: error.code === 'ENOENT'
          ? 'Belum ada observasi cPanel. Konektor MCP belum dapat membaca server live.'
          : 'Observasi cPanel tidak dapat dibaca.',
        evidence: null,
      };
    }
    try {
      assertNoSecrets(raw, 'observasi cPanel');
    } catch (error) {
      return { status: 'blocked', detail: `Observasi cPanel ditolak: ${error.message}`, evidence: null };
    }
    const observedAt = typeof raw.observedAt === 'string' ? new Date(raw.observedAt) : null;
    if (!observedAt || Number.isNaN(observedAt.getTime())) {
      return { status: 'blocked', detail: 'Observasi cPanel tanpa waktu observasi yang sah.', evidence: null };
    }
    const ageMinutes = (now().getTime() - observedAt.getTime()) / 60000;
    const fresh = ageMinutes >= 0 && ageMinutes <= maxAgeMinutes;
    return {
      status: fresh ? 'present' : 'blocked',
      detail: fresh
        ? `Observasi cPanel ${ageMinutes.toFixed(0)} menit lalu. Snapshot, bukan pembacaan langsung.`
        : `Observasi cPanel basi (${ageMinutes.toFixed(0)} menit). Anggap tidak tersedia.`,
      evidence: {
        observedAt: observedAt.toISOString(),
        source: typeof raw.source === 'string' ? raw.source : null,
        host: typeof raw.host === 'string' ? raw.host : null,
        docroot: typeof raw.docroot === 'string' ? raw.docroot : null,
        version: typeof raw.version === 'string' ? raw.version : null,
        build: typeof raw.build === 'string' ? raw.build : null,
        releaseId: typeof raw.releaseId === 'string' ? raw.releaseId : null,
        identityVerified: raw.identityVerified === true,
        files: Array.isArray(raw.files)
          ? raw.files
            .filter(entry => entry && typeof entry.path === 'string' && RELEASE_FILES.includes(entry.path))
            .map(entry => ({
              path: entry.path,
              sha256: typeof entry.sha256 === 'string' && /^[0-9a-f]{64}$/.test(entry.sha256) ? entry.sha256 : null,
              bytes: Number.isInteger(entry.bytes) ? entry.bytes : null,
            }))
            .filter(entry => entry.sha256)
          : [],
        fresh,
        ageMinutes: Math.round(ageMinutes),
      },
    };
  };
}

export function releaseState(report, now = new Date()) {
  const checked = report?.checkedAt ? new Date(report.checkedAt) : null;
  if (!checked || Number.isNaN(checked.getTime())) return 'unknown';
  const ageMs = now.getTime() - checked.getTime();
  if (ageMs < 0) return 'unknown';
  if (report?.error) return 'error';
  return ageMs <= 5 * 60_000 * 3 ? 'fresh' : 'stale';
}

/**
 * Laporan lengkap. Semua provider dapat diinjeksi supaya test tidak menyentuh
 * jaringan, produksi, atau direktori proyek sungguhan.
 */
export async function buildReleaseReport({
  releasesRoot,
  projectRoot,
  liveUrl,
  fetcher = fetch,
  cpanelProvider = null,
  now = new Date(),
  ttlMs = 60_000,
  cache = null,
} = {}) {
  if (cache && cache.report && now.getTime() - cache.at < ttlMs) return { ...cache.report, cached: true };
  const checkedAt = now.toISOString();
  const errors = [];

  let approved = { status: 'unknown', release: null, detail: 'releasesRoot tidak diberikan.', releases: [] };
  try {
    approved = await latestApprovedRelease(releasesRoot);
  } catch (error) {
    errors.push(`Manifest: ${error.message}`);
  }

  let local = null;
  try {
    local = await localDeployment(projectRoot);
  } catch (error) {
    errors.push(`Lokal: ${error.message}`);
  }

  let live;
  try {
    live = await liveDeployment(liveUrl, fetcher);
  } catch (error) {
    errors.push(`Live: ${error.message}`);
    live = { status: 'error', url: liveUrl, verified: false, version: null, build: null, detail: 'Pemeriksaan live gagal tanpa keterangan.' };
  }

  const cpanel = await collectCpanelEvidence(cpanelProvider);
  const comparison = compareDeployments({ approved: approved.release, local, live, cpanel });

  const report = {
    checkedAt,
    liveUrl,
    latestApproved: {
      status: approved.release ? 'present' : 'unknown',
      releaseId: approved.release?.releaseId ?? null,
      version: approved.release?.manifest?.version ?? null,
      build: approved.release?.manifest?.build ?? null,
      commit: approved.release?.manifest?.commit ?? null,
      approvedAt: approved.release?.manifest?.approvedAt ?? null,
      approvedBy: approved.release?.manifest?.approvedBy ?? null,
      artifact: approved.release?.manifest?.artifact ?? null,
      availableReleases: (approved.releases || []).map(item => ({ releaseId: item.releaseId, manifest: item.manifestStatus })),
      detail: approved.detail,
    },
    local,
    live: {
      ...live,
      status: live.status || (live.verified ? 'present' : 'unknown'),
      identity: live.verified ? 'VERIFIED' : 'UNVERIFIED',
    },
    comparison,
    cpanel,
    freshness: 'fresh',
    error: errors.length ? errors.join(' · ') : null,
  };

  report.freshness = releaseState(report, now);
  if (cache) Object.assign(cache, { report, at: now.getTime() });
  return report;
}
