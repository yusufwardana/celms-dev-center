import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_ROOT = path.resolve('D:/Project/celms-prod');
const KNOWN_EXECUTABLES = new Set(['php', 'php.exe', 'composer', 'composer.bat', 'composer.phar', 'node', 'node.exe', 'npm', 'npm.cmd', process.execPath]);

function normalizeExecutable(value, warnings, name) {
  const normalized = String(value || '').trim();
  if (!normalized) return normalized;
  if (/["'`$&|<>]/.test(normalized) || /;\s/.test(normalized)) {
    warnings.push(`${name} ditolak karena mengandung karakter shell. Nilai bawaan dipakai.`);
    return '';
  }
  if (KNOWN_EXECUTABLES.has(normalized)) return normalized;
  if (path.isAbsolute(normalized) && fs.existsSync(normalized)) return normalized;
  if (/^[A-Za-z]:[\\/][^\"'`$&|<>]*$/.test(normalized) && fs.existsSync(normalized)) return normalized;
  warnings.push(`${name} "${normalized}" tidak ada dalam daftar executable yang dikenal. Cek path lokal sebelum menyimpan.`);
  return '';
}

export function resolveWorkspaceSettings(env = {}, fallbackRoot = DEFAULT_ROOT) {
  const warnings = [];
  const requested = String(env.CELMS_PROJECT_ROOT || '').trim();
  let projectRoot = path.resolve(fallbackRoot);
  let source = 'default';
  if (requested) {
    const candidate = path.resolve(requested);
    const rootMarker = path.join(candidate, 'composer.json');
    if (candidate !== path.resolve(fallbackRoot) && !candidate.startsWith(`${path.resolve(fallbackRoot)}${path.sep}`) && candidate !== path.resolve('D:/Project/celms-dev-center')) {
      warnings.push('CELMS_PROJECT_ROOT di luar direktori proyek yang diizinkan. Nilai bawaan dipakai.');
    } else if (!fs.existsSync(rootMarker)) {
      warnings.push('CELMS_PROJECT_ROOT tidak berisi composer.json. Nilai bawaan dipakai.');
    } else {
      projectRoot = candidate;
      source = 'env';
    }
  }
  const php = normalizeExecutable(env.CELMS_PHP || 'php', warnings, 'CELMS_PHP') || 'php';
  const composer = normalizeExecutable(env.CELMS_COMPOSER || 'composer', warnings, 'CELMS_COMPOSER') || 'composer';
  return {
    projectRoot,
    php,
    composer,
    sources: { projectRoot: source, php: env.CELMS_PHP ? 'env' : 'default', composer: env.CELMS_COMPOSER ? 'env' : 'default' },
    warnings
  };
}
