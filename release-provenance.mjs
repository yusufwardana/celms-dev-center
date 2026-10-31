// Release Provenance — bukti asal-usul artefak rilis.
//
// Yang dibuktikan di sini hanya yang bisa dihitung ulang dari disk:
// - SHA-256 artefak ZIP vs metadata manifest
// - hash 5 berkas allowlist di dalam ZIP
// - apakah isi berkas itu ada di riwayat git repo sumber (setelah normalisasi CRLF)
//
// Commit sumber TIDAK pernah ditebak. Bila bukti tidak cukup, hasilnya BLOCKED/PARTIAL.

import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { RELEASE_FILES } from './release-monitor.mjs';

const run = promisify(execFile);

const normalize = (buffer) => Buffer.from(buffer.toString('binary').replace(/\r\n/g, '\n'), 'binary');
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

export async function hashFile(target) {
  const content = await readFile(target);
  return { sha256: sha256(content), bytes: content.length };
}

/**
 * Baca daftar entri dan isi berkas dari ZIP memakai Python zipfile (read-only).
 * Tidak mengekstrak ke disk dan tidak menulis apa pun.
 */
const PY = process.platform === 'win32' ? 'python' : 'python3';

export async function listZipEntries(zipPath) {
  const script = 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);sys.stdout.buffer.write(bytes([10]).join(n.encode() for n in z.namelist() if not n.endswith("/")))';
  const { stdout } = await run(PY, ['-c', script, zipPath], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return stdout.split(String.fromCharCode(10)).filter(Boolean);
}

export async function readZipEntry(zipPath, entry) {
  const { stdout } = await run(PY, ['-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);sys.stdout.buffer.write(z.read(sys.argv[2]))', zipPath, entry], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
}

async function zipEntriesFor(zipPath, files) {
  const listing = await listZipEntries(zipPath);
  const result = [];
  for (const file of files) {
    const exact = listing.find((name) => name === file);
    const prefixed = listing.find((name) => name.endsWith(`/application/${file}`)) || listing.find((name) => name.endsWith(`/${file}`));
    result.push({ path: file, entry: exact || prefixed || null });
  }
  return result;
}

async function git(repoPath, args) {
  try {
    const { stdout } = await run('git', ['-C', repoPath, ...args], { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 });
    return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
  } catch {
    return null;
  }
}

/** Cari commit yang memuat isi berkas identik (setelah normalisasi akhir baris). */
export async function findFileInHistory({ repoPath, filePath, expectedSha }) {
  const commitsRaw = await git(repoPath, ['log', '--all', '--format=%H|%h|%ad|%s', '--date=short', '--', filePath]);
  if (!commitsRaw) return { status: 'unavailable', matches: [], reason: 'riwayat git tidak dapat dibaca' };
  const commits = commitsRaw.toString('utf8').split('\n').filter(Boolean).map((line) => {
    const [hash, short, date, ...subject] = line.split('|');
    return { hash, short, date, subject: subject.join('|') };
  });
  const matches = [];
  for (const commit of commits) {
    const blob = await git(repoPath, ['show', `${commit.hash}:${filePath}`]);
    if (!blob) continue;
    if (sha256(normalize(blob)) === expectedSha) matches.push(commit);
  }
  return { status: matches.length ? 'found' : 'absent', matches, checkedCommits: commits.length };
}

/**
 * Audit provenance lengkap untuk satu rilis.
 * Verdict:
 * - VERIFIED  : artefak cocok + seluruh 5 berkas cocok dengan satu commit
 * - PARTIAL   : artefak cocok tetapi bukti commit tidak lengkap
 * - BLOCKED   : artefak tidak cocok / tidak dapat dibaca
 */
export async function auditReleaseProvenance({ releaseDir, repoPath, files = RELEASE_FILES, manifest = null } = {}) {
  const declared = manifest?.artifact ?? null;
  const zipName = declared?.name;
  if (!zipName) {
    return { verdict: 'BLOCKED', reasons: ['manifest tidak mencatat artefak ZIP'], files: [], artifact: null };
  }
  const zipPath = path.join(releaseDir, zipName);
  let artifact;
  try {
    const info = await hashFile(zipPath);
    artifact = {
      name: zipName,
      path: zipPath,
      bytes: info.bytes,
      sha256: info.sha256,
      declaredSha256: declared.sha256 ?? null,
      declaredBytes: declared.bytes ?? null,
      checksum: declared.sha256 ? (declared.sha256 === info.sha256 ? 'verified' : 'mismatch') : 'unverified',
      sizeMatch: declared.bytes ? declared.bytes === info.bytes : null,
    };
  } catch {
    return { verdict: 'BLOCKED', reasons: [`artefak ${zipName} tidak dapat dibaca`], files: [], artifact: null };
  }

  const listing = await listZipEntries(zipPath);
  const entries = await zipEntriesFor(zipPath, files);
  const fileEvidence = [];
  for (const entry of entries) {
    if (!entry.entry) {
      fileEvidence.push({ path: entry.path, status: 'absent_in_zip' });
      continue;
    }
    const content = await readZipEntry(zipPath, entry.entry);
    const normalized = normalize(content);
    const digest = sha256(normalized);
    const history = await findFileInHistory({ repoPath, filePath: entry.path, expectedSha: digest });
    fileEvidence.push({
      path: entry.path,
      entry: entry.entry,
      bytes: content.length,
      sha256: digest,
      historyStatus: history.status,
      matchingCommits: (history.matches || []).map((commit) => commit.short),
      checkedCommits: history.checkedCommits ?? 0,
    });
  }

  const verified = fileEvidence.filter((file) => file.historyStatus === 'found');
  const commonCommits = verified.length
    ? verified.map((file) => new Set(file.matchingCommits)).reduce((left, right) => new Set([...left].filter((item) => right.has(item))))
    : new Set();
  const commitCandidates = [...commonCommits];
  const allFilesProven = verified.length === files.length && commitCandidates.length === 1;

  const reasons = [];
  if (artifact.checksum !== 'verified') reasons.push(artifact.checksum === 'mismatch' ? 'SHA-256 ZIP berbeda dari manifest' : 'manifest tidak mencatat SHA-256 artefak');
  if (!verified.length) reasons.push('tidak ada berkas sampel yang jejaknya ditemukan di riwayat git repo sumber');
  if (verified.length && !commitCandidates.length) reasons.push('berkas cocok dengan commit yang berbeda-beda; satu commit sumber tidak dapat disimpulkan');
  if (commitCandidates.length === 1 && !allFilesProven) reasons.push(`hanya ${verified.length}/${files.length} berkas menunjuk commit ${commitCandidates[0]}`);

  const verdict = artifact.checksum !== 'verified'
    ? 'BLOCKED'
    : allFilesProven ? 'VERIFIED' : 'PARTIAL';

  return {
    verdict,
    reasons,
    artifact,
    files: fileEvidence,
    commitCandidates,
    provenCommit: allFilesProven ? commitCandidates[0] : null,
    sampling: {
      files: files.length,
      zipEntries: listing.length,
      basis: 'sampled-file match',
      note: `${files.length} berkas allowlist dari ${listing.length} entri ZIP — bukti sampel, bukan bukti seluruh deployment identik.`,
    },
    checkedAt: new Date().toISOString(),
  };
}
