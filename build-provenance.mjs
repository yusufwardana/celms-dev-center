// Build-time release identity. Every field comes from a real build execution:
// git state, hashed files, hashed artifact. Nothing is accepted as free-form input.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';

const GENERATOR = 'celms-build-provenance/1';
const IDENTITY_FILES = ['composer.json', 'composer.lock', 'config/version.php', 'public/index.php', 'routes/web.php'];

function git(cwd, args) {
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

export function hashBytes(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

export function sha256File(path) {
  return hashBytes(readFileSync(path));
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

// Stable hash of the file manifest: sorted paths, no formatting variance.
export function manifestHash(files) {
  const canonical = [...files]
    .map(file => `${file.path}\u0000${file.sha256}\u0000${file.bytes}`)
    .sort()
    .join('\u0001');
  return hashBytes(Buffer.from(canonical, 'utf8'));
}

export function readBuildState(projectRoot) {
  const root = resolve(projectRoot);
  const head = git(root, ['rev-parse', 'HEAD']);
  const status = git(root, ['status', '--porcelain']);
  const composer = readJson(join(root, 'composer.json'));
  return {
    projectRoot: root,
    commit: head,
    branch: git(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
    workingTreeClean: head !== null && status !== null && status === '',
    workingTreeChanges: status ? status.split('\n').filter(Boolean).length : null,
    remote: git(root, ['remote', 'get-url', 'origin']),
    tagsAtHead: git(root, ['tag', '--points-at', 'HEAD']),
    phpRequirement: composer?.require?.php ?? null,
    composerLock: existsSync(join(root, 'composer.lock')) ? sha256File(join(root, 'composer.lock')) : null,
    vendorPresent: existsSync(join(root, 'vendor', 'autoload.php')),
  };
}

export function buildFileManifest(projectRoot, { files = IDENTITY_FILES } = {}) {
  const root = resolve(projectRoot);
  return files
    .filter(file => existsSync(join(root, file)))
    .map(file => {
      const buffer = readFileSync(join(root, file));
      return { path: file, bytes: buffer.length, sha256: hashBytes(buffer) };
    });
}

// Generate the release manifest for a build that actually ran.
export function createBuildManifest({
  projectRoot,
  artifactPath = null,
  releaseId,
  version,
  build,
  channel = 'staging',
  builtAt = null,
  buildTool = null,
  files = IDENTITY_FILES,
} = {}) {
  const state = readBuildState(projectRoot);
  const fileManifest = buildFileManifest(projectRoot, { files });
  const artifact = artifactPath && existsSync(artifactPath)
    ? (() => {
        const bytes = readFileSync(artifactPath);
        return { name: artifactPath.split(/[\\/]/).pop(), bytes: bytes.length, sha256: hashBytes(bytes) };
      })()
    : null;

  return {
    schema: 2,
    release_id: releaseId ?? null,
    version: version ?? null,
    build: build ?? null,
    channel,
    release_date: builtAt ? new Date(builtAt).toISOString() : null,
    commit: state.commit,
    build_provenance: {
      generator: GENERATOR,
      generated_at: new Date().toISOString(),
      build_tool: buildTool,
      branch: state.branch,
      working_tree_clean: state.workingTreeClean,
      working_tree_changes: state.workingTreeChanges,
      remote: state.remote,
      tags_at_head: state.tagsAtHead ? state.tagsAtHead.split('\n').filter(Boolean) : [],
      php_requirement: state.phpRequirement,
      composer_lock_sha256: state.composerLock,
      vendor_present: state.vendorPresent,
      identity_files: files.length,
    },
    artifact,
    files: fileManifest,
    file_manifest_sha256: manifestHash(fileManifest),
    approved: false,
  };
}

// Refuse to write a build manifest into any project that is not the Dev Center itself.
export function writeBuildManifest(manifest, outPath, { allowInsideProject = false, projectRoot = null } = {}) {
  if (isAbsolute(outPath) && projectRoot && !allowInsideProject) {
    const rel = relative(resolve(projectRoot), resolve(outPath));
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) {
      throw new Error(`menolak menulis manifest build ke dalam source project: ${outPath}`);
    }
  }
  mkdirSync(join(outPath, '..'), { recursive: true });
  writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n');
  return outPath;
}

// A manifest is only usable as release identity when it came out of a clean build.
export function validateBuildManifest(manifest) {
  const reasons = [];
  if (!manifest?.commit) reasons.push('manifest tidak mencatat commit build');
  if (manifest?.build_provenance?.working_tree_clean !== true) reasons.push('working tree tidak bersih saat build');
  if (!manifest?.artifact?.sha256) reasons.push('artefak build tidak di-hash');
  if (!manifest?.release_id) reasons.push('release id kosong');
  if (!manifest?.version) reasons.push('versi kosong');
  if (!manifest?.file_manifest_sha256) reasons.push('hash manifest berkas kosong');
  if (manifest?.file_manifest_sha256 && manifestHash(manifest.files ?? []) !== manifest.file_manifest_sha256) {
    reasons.push('hash manifest berkas tidak cocok dengan daftar berkas');
  }
  if (manifest?.approved === true) reasons.push('manifest build tidak boleh menandai dirinya approved');
  return { verdict: reasons.length ? 'INCOMPLETE' : 'VERIFIED_INPUTS', reasons, commit: manifest?.commit ?? null };
}

export const BUILD_IDENTITY_FILES = IDENTITY_FILES;
export const BUILD_GENERATOR = GENERATOR;
