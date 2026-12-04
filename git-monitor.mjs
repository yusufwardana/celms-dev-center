import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
async function git(root, args) {
  const { stdout } = await execute('git', ['--no-optional-locks', '-C', root, ...args], {
    windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  return stdout;
}

export function describeFile(file, status) {
  const normalized = file.replaceAll('\\', '/');
  const area = /(^|\/)(tests?|.*\.test\.[cm]?js)(\/|$)/i.test(normalized) ? 'Pengujian'
    : /migration/i.test(normalized) ? 'Struktur database'
    : /views\/|public\/|\.css$|\.html$/.test(normalized) ? 'Tampilan dan interaksi'
    : /routes\/|controller|api/i.test(normalized) ? 'Alur permintaan dan endpoint'
    : /service|builder|version|monitor/i.test(normalized) ? 'Logika aplikasi'
    : /config\/|\.ai\/|\.agents\//.test(normalized) ? 'Konfigurasi dan aturan proyek'
    : 'Berkas proyek';
  const action = status.includes('D') ? 'Dihapus' : status.includes('R') ? 'Dipindahkan atau diganti nama'
    : status.includes('A') || status === '??' ? 'Ditambahkan' : status.includes('U') ? 'Konflik perlu diselesaikan' : 'Diubah';
  return { area, explanation: `${action}. ${area}; tinjau perubahan pada ${normalized.split('/').at(-1)}.` };
}

export function parseStatus(output) {
  const tokens = output.split('\0');
  const files = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;
    const status = token.slice(0, 2), file = token.slice(3);
    const original = /[RC]/.test(status) ? tokens[++i] : null;
    files.push({ path: file, original, status, staged: ![' ', '?'].includes(status[0]),
      unstaged: status[1] !== ' ', ...describeFile(file, status) });
  }
  return files;
}

export async function commitMonitor(root, commit = null) {
  if (commit !== null && !/^[a-f0-9]{40}$/.test(commit)) throw new Error('ID commit tidak valid.');
  await git(root, ['rev-parse', '--show-toplevel']);
  const [branch, status, history, upstream] = await Promise.all([
    git(root, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => 'HEAD terpisah'),
    git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all']),
    git(root, ['log', '-12', '--format=%H%x1f%h%x1f%aI%x1f%s']).catch(() => ''),
    git(root, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']).catch(() => null),
  ]);
  const files = parseStatus(status);
  const statistics = await git(root, ['diff', 'HEAD', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--']).catch(() => '');
  const lineCounts = new Map(statistics.split('\0').filter(Boolean).map(entry => {
    const [added, removed, ...name] = entry.split('\t');
    return [name.join('\t'), { added: added === '-' ? null : Number(added), removed: removed === '-' ? null : Number(removed) }];
  }));
  for (const file of files) {
    const counts = lineCounts.get(file.path);
    if (counts) Object.assign(file, counts);
  }
  const commits = history.trim().split('\n').filter(Boolean).map(line => {
    const [id, shortId, date, ...subject] = line.split('\x1f');
    return { id, shortId, date, subject: subject.join(' ') };
  });
  let detail = null;
  if (commit) {
    const names = await git(root, ['diff-tree', '--root', '--no-commit-id', '--name-status', '--no-renames', '-r', '-z', commit, '--']);
    const tokens = names.split('\0');
    const changed = [];
    for (let i = 0; i + 1 < tokens.length; i += 2) {
      if (tokens[i]) changed.push({ status: tokens[i], path: tokens[i + 1], ...describeFile(tokens[i + 1], tokens[i]) });
    }
    const stats = await git(root, ['show', '--format=', '--shortstat', '--no-ext-diff', '--no-textconv', commit, '--']);
    detail = { id: commit, files: changed, stats: stats.trim() };
  }
  const areas = [...new Set(files.map(file => file.area))];
  const conflicts = files.filter(file => /U|AA|DD/.test(file.status)).length;
  const counts = upstream?.trim().split(/\s+/).map(Number);
  return { checkedAt: new Date().toISOString(), root, branch: branch.trim(), files, commits, detail,
    clean: files.length === 0, conflicts,
    staged: files.filter(file => file.staged).length,
    unstaged: files.filter(file => file.unstaged).length,
    upstream: counts ? { ahead: counts[0], behind: counts[1] } : null,
    summary: files.length ? `${files.length} berkas belum di-commit. Area perubahan: ${areas.join(', ')}.` : 'Semua perubahan sudah tercatat dalam Git.',
    suggestedMessage: files.length ? `chore: perbarui ${areas.join(', ').toLowerCase()}` : '',
    explanationBasis: 'Ringkasan berdasarkan nama, status berkas, dan pesan commit; belum menilai perilaku atau hasil pengujian kode.' };
}
