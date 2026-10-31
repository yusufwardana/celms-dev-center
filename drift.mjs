import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

/**
 * Berkas yang boleh dibandingkan. Tidak ada `.env`, kunci, atau data pengguna.
 */
export const ALLOWED_FILES = [
  'composer.json',
  'composer.lock',
  'config/version.php',
  'routes/web.php',
  'artisan',
];

const VERDICTS = new Set(['MATCH', 'DRIFT', 'UNKNOWN', 'UNREACHABLE']);

function verdict(value) {
  if (!VERDICTS.has(value)) throw new Error(`verdict tidak dikenal: ${value}`);
  return value;
}

function safeRelative(relativePath) {
  if (typeof relativePath !== 'string' || !relativePath) return false;
  if (relativePath.includes('..') || path.isAbsolute(relativePath) || relativePath.includes('\\')) return false;
  return ALLOWED_FILES.includes(relativePath);
}

/**
 * Hash file yang diizinkan. File di luar daftar ditolak, bukan diabaikan diam-diam.
 */
export async function collectFileManifest(rootPath, files = ALLOWED_FILES) {
  const root = path.resolve(rootPath);
  const manifest = [];

  for (const relativePath of files) {
    if (!safeRelative(relativePath)) {
      manifest.push({ path: relativePath, present: false, sha256: null, bytes: null, reason: 'di luar daftar berkas yang diizinkan' });
      continue;
    }

    try {
      const content = await readFile(path.join(root, relativePath));
      manifest.push({
        path: relativePath,
        present: true,
        sha256: createHash('sha256').update(content).digest('hex'),
        bytes: content.length,
      });
    } catch (error) {
      manifest.push({
        path: relativePath,
        present: false,
        sha256: null,
        bytes: null,
        reason: error.code === 'ENOENT' ? 'berkas tidak ditemukan' : 'berkas tidak dapat dibaca',
      });
    }
  }

  return manifest;
}

function dimension(id, label, baselineValue, targetValue, options = {}) {
  const comparable = baselineValue !== null && baselineValue !== undefined && targetValue !== null && targetValue !== undefined;
  let state;

  if (!comparable) state = 'UNKNOWN';
  else if (baselineValue === targetValue) state = 'MATCH';
  else state = 'DRIFT';

  if (options.force) state = options.force;

  return {
    id,
    label,
    verdict: verdict(state),
    advisory: Boolean(options.advisory),
    baseline: baselineValue ?? null,
    target: targetValue ?? null,
    detail: options.detail ?? (state === 'MATCH'
      ? 'Nilai sama pada kedua instance.'
      : state === 'DRIFT'
        ? 'Nilai berbeda; perlu ditinjau sebelum rilis.'
        : 'Nilai tidak tersedia pada salah satu sisi; tidak disimpulkan.'),
  };
}

function dependencyFingerprint(observation) {
  const dependencies = observation?.app?.dependencies;
  if (!Array.isArray(dependencies) || dependencies.length === 0) return null;
  return dependencies
    .map(item => `${item.name}@${item.constraint}`)
    .sort()
    .join('|');
}

/**
 * Bandingkan dua observasi instance. Tidak pernah menyimpulkan MATCH dari data
 * yang hilang: dimensi tanpa bukti menjadi UNKNOWN, instance mati UNREACHABLE.
 */
export function buildDriftReport({ baselineId, targetId, baseline, target, baselineFiles = [], targetFiles = [] }) {
  if (!baseline || !target) {
    return {
      baselineId: baselineId ?? null,
      targetId: targetId ?? null,
      checkedAt: new Date().toISOString(),
      verdict: 'UNREACHABLE',
      dimensions: [],
      files: [],
      detail: 'Salah satu instance tidak memiliki observasi. Tidak ada perbandingan yang dibuat.',
    };
  }

  const baselineDown = baseline.status === 'missing' || baseline.status === 'error';
  const targetDown = target.status === 'missing' || target.status === 'error';

  if (baselineDown || targetDown) {
    return {
      baselineId: baselineId ?? null,
      targetId: targetId ?? null,
      checkedAt: new Date().toISOString(),
      verdict: 'UNREACHABLE',
      dimensions: [],
      files: [],
      detail: `Observasi tidak dapat dibandingkan (baseline: ${baseline.status}, target: ${target.status}).`,
    };
  }

  const dimensions = [
    dimension('version', 'Versi aplikasi', baseline.app?.version ?? null, target.app?.version ?? null),
    dimension('build', 'Build', baseline.app?.build ?? null, target.app?.build ?? null),
    dimension('framework', 'Framework', baseline.app?.frameworkVersion ?? null, target.app?.frameworkVersion ?? null),
    dimension('commit', 'Commit deployment', baseline.git?.commit ?? null, target.git?.commit ?? null),
    dimension('dependencies', 'Manifest dependency', dependencyFingerprint(baseline), dependencyFingerprint(target)),
    dimension('migrations', 'Status migrasi database', null, null, { force: 'UNKNOWN', advisory: true, detail: 'Tidak diperiksa: dashboard tidak menyambung database instance.' }),
  ];

  const baselineByPath = new Map(baselineFiles.map(item => [item.path, item]));
  const files = targetFiles.map(targetFile => {
    const baseFile = baselineByPath.get(targetFile.path);
    let state = 'UNKNOWN';
    if (baseFile && baseFile.present && targetFile.present) {
      state = baseFile.sha256 === targetFile.sha256 ? 'MATCH' : 'DRIFT';
    }

    return {
      path: targetFile.path,
      verdict: verdict(state),
      baselineSha256: baseFile?.sha256 ?? null,
      targetSha256: targetFile.sha256 ?? null,
      baselinePresent: Boolean(baseFile?.present),
      targetPresent: Boolean(targetFile.present),
      detail: state === 'MATCH'
        ? 'Isi berkas identik.'
        : state === 'DRIFT'
          ? 'Hash berbeda; isi berkas tidak sama.'
          : 'Berkas tidak tersedia di salah satu sisi.',
    };
  });

  const states = [
    ...dimensions.filter(item => !item.advisory).map(item => item.verdict),
    ...files.map(item => item.verdict),
  ];
  const overall = states.includes('DRIFT')
    ? 'DRIFT'
    : states.includes('UNKNOWN')
      ? 'UNKNOWN'
      : 'MATCH';

  return {
    baselineId: baselineId ?? null,
    targetId: targetId ?? null,
    checkedAt: new Date().toISOString(),
    verdict: verdict(overall),
    dimensions,
    files,
    detail: overall === 'MATCH'
      ? 'Seluruh dimensi yang diperiksa sama. Ini bukan bukti deployment identik di luar berkas yang dibandingkan.'
      : overall === 'DRIFT'
        ? 'Ada perbedaan nyata pada dimensi yang diperiksa.'
        : 'Sebagian dimensi tidak memiliki bukti di kedua sisi.',
  };
}
