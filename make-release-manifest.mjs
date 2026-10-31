import { createHash } from 'node:crypto';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileFingerprint, MANIFEST_NAME, MANIFEST_SCHEMA, parseVersionMarker } from './release-monitor.mjs';

/**
 * Pembuat manifest rilis. Menulis satu berkas JSON di dalam direktori rilis.
 *
 * Aturan:
 * - hanya membaca berkas di dalam direktori rilis dan (opsional) repo sumber
 * - tidak mengubah artefak rilis
 * - field yang tidak dapat dibuktikan dibiarkan null, bukan dikarang
 * - status approved hanya bila diminta eksplisit lewat --approve
 */

const root = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

function arg(name, fallback = null) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : true;
}

async function sha256File(target) {
  const content = await readFile(target);
  return { sha256: createHash('sha256').update(content).digest('hex'), bytes: content.length };
}

async function pickArtifact(dir) {
  let entries;
  try {
    entries = (await readdir(dir, { withFileTypes: true })).filter(entry => entry.isFile());
  } catch {
    return null;
  }
  const preferred = entries
    .map(entry => entry.name)
    .filter(name => /\.(zip|tar\.gz|tgz)$/i.test(name))
    .sort();
  if (!preferred.length) return null;
  const name = preferred[0];
  const info = await sha256File(path.join(dir, name));
  return { name, bytes: info.bytes, sha256: info.sha256 };
}

export async function buildManifest({ releaseDir, sourceRoot = null, commit = null, approved = false, approvedBy = null, note = null }) {
  const absolute = path.resolve(releaseDir);
  const appDir = path.join(absolute, 'application');

  let versionSource;
  try {
    versionSource = await readFile(path.join(appDir, 'config/version.php'), 'utf8');
  } catch {
    throw new Error(`config/version.php tidak ditemukan di ${appDir}. Manifest tidak dibuat tanpa bukti versi.`);
  }
  const marker = parseVersionMarker(versionSource);

  const files = await fileFingerprint(appDir);
  if (!files.some(entry => entry.sha256)) throw new Error('Tidak ada berkas allowlist yang dapat dihash. Manifest dibatalkan.');

  let resolvedCommit = commit && /^[0-9a-f]{7,40}$/.test(String(commit)) ? String(commit) : null;
  let commitSource = resolvedCommit ? 'argumen --commit' : null;

  if (!resolvedCommit && sourceRoot) {
    // Bukti commit hanya dari repo sumber yang diminta eksplisit; bukan tebakan.
    try {
      const { execFile } = await import('node:child_process');
      const head = await new Promise(resolve => {
        execFile('git', ['-C', path.resolve(sourceRoot), 'rev-parse', '--short', 'HEAD'], { timeout: 8000, windowsHide: true }, (error, stdout) => resolve(error ? null : String(stdout).trim()));
      });
      if (head) {
        resolvedCommit = head;
        commitSource = 'git HEAD repo sumber saat manifest dibuat';
      }
    } catch {
      commitSource = null;
    }
  }

  const artifact = await pickArtifact(absolute);
  const manifest = {
    schema: MANIFEST_SCHEMA,
    release_id: path.basename(absolute),
    version: marker.version,
    build: marker.build,
    release_date: marker.releaseDate,
    commit: resolvedCommit,
    approved: approved === true,
    approved_at: approved === true ? new Date().toISOString() : null,
    approved_by: approved === true ? (approvedBy ? String(approvedBy) : 'local-operator') : null,
    artifact,
    files: files.map(entry => ({ path: entry.path, sha256: entry.sha256, bytes: entry.bytes })),
    generated_at: new Date().toISOString(),
    evidence: {
      version_source: 'application/config/version.php · default kode',
      commit_source: commitSource,
      artifact_hashed: Boolean(artifact),
      runtime_verified: false,
    },
    note: note ? String(note).slice(0, 400) : null,
  };

  const target = path.join(absolute, MANIFEST_NAME);
  await writeFile(target, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { target, manifest };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const releaseDir = arg('release');
  if (!releaseDir) {
    console.error('Pakai: node make-release-manifest.mjs --release D:/Project/celms-releases/<id> [--source D:/Project/celms-prod] [--commit <sha>] [--approve --by <nama>] [--note "..."]');
    process.exitCode = 2;
  } else {
    try {
      const result = await buildManifest({
        releaseDir,
        sourceRoot: arg('source'),
        commit: arg('commit'),
        approved: arg('approve') === true,
        approvedBy: arg('by'),
        note: arg('note'),
      });
      console.log(JSON.stringify({ target: result.target, manifest: result.manifest }, null, 2));
    } catch (error) {
      console.error(`Gagal membuat manifest: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
