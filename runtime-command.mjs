import fs from 'node:fs';
import path from 'node:path';
export function resolveRuntimeCommand(
  command,
  args,
  { platform = process.platform, env = process.env, php = 'php' } = {},
) {
  if (/\.phar$/i.test(command)) return { command: php, args: [command, ...args] };
  if (platform === 'win32' && /^composer(?:\.bat|\.cmd|\.exe)?$/i.test(path.basename(command))) {
    const dirs = [
      ...(command.includes('/') || command.includes('\\') ? [path.dirname(command)] : []),
      ...(env.Path || env.PATH || '').split(';'),
      ...(env.LOCALAPPDATA ? [path.join(env.LOCALAPPDATA, 'Composer', 'bin')] : []),
      ...(env.ProgramData ? [path.join(env.ProgramData, 'ComposerSetup', 'bin')] : []),
    ];
    for (const dir of dirs) {
      if (!dir) continue;
      const phar = path.join(dir, 'composer.phar');
      if (fs.existsSync(phar)) return { command: php, args: [phar, ...args] };
    }
  }
  return { command, args };
}
export function classifyDiagnostic(action, code, output) {
  if (code === 0) return { status: 'success' };
  if (action === 'audit' && code === 1) {
    try {
      const start = output.indexOf('{');
      const report = JSON.parse(output.slice(start));
      const advisories = Object.values(report.advisories || {}).reduce(
        (total, items) => total + (Array.isArray(items) ? items.length : 0),
        0,
      );
      if (advisories)
        return {
          status: 'attention',
          summary: `${advisories} advisory keamanan ditemukan. Perintah audit berhasil dijalankan.`,
        };
    } catch {}
  }
  return { status: 'failed' };
}
