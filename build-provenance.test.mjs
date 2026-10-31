// Build provenance tests: real git repos, real bytes. No network, no production paths.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createBuildManifest,
  validateBuildManifest,
  writeBuildManifest,
  manifestHash,
  readBuildState,
  BUILD_IDENTITY_FILES,
} from './build-provenance.mjs';

function repo(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'celms-build-'));
  execFileSync('git', ['-C', dir, 'init', '-q']);
  execFileSync('git', ['-C', dir, 'config', 'user.email', 't@example.test']);
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'test']);
  const content = {
    'composer.json': '{"require":{"php":"^8.3"}}\n',
    'composer.lock': '{"packages":[]}\n',
    'config/version.php': '<?php return 1;\n',
    'public/index.php': '<?php echo 1;\n',
    'routes/web.php': '<?php // routes\n',
    ...files,
  };
  for (const [name, body] of Object.entries(content)) {
    const target = join(dir, name);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, body);
  }
  execFileSync('git', ['-C', dir, 'add', '-A']);
  execFileSync('git', ['-C', dir, 'commit', '-q', '-m', 'build']);
  return dir;
}

test('a clean build records commit, clean tree and every identity file', () => {
  const dir = repo();
  const out = mkdtempSync(join(tmpdir(), 'celms-artifact-'));
  try {
    const artifactPath = join(out, 'celms-release.zip');
    writeFileSync(artifactPath, 'zip-bytes');
    const manifest = createBuildManifest({ projectRoot: dir, artifactPath, releaseId: '20261101-000000', version: '1.2', build: 1001, builtAt: '2026-11-01T00:00:00Z' });
    assert.equal(manifest.artifact.bytes, 9);
    assert.equal(manifest.commit.length, 40);
    assert.equal(manifest.build_provenance.working_tree_clean, true);
    assert.equal(manifest.files.length, BUILD_IDENTITY_FILES.length);
    assert.equal(manifest.approved, false);
    const check = validateBuildManifest(manifest);
    assert.equal(check.verdict, 'VERIFIED_INPUTS', check.reasons.join('; '));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
});

test('an uncommitted change blocks the manifest from being release identity', () => {
  const dir = repo();
  try {
    writeFileSync(join(dir, 'routes/web.php'), '<?php // changed\n');
    const state = readBuildState(dir);
    assert.equal(state.workingTreeClean, false);
    const manifest = createBuildManifest({ projectRoot: dir, releaseId: 'r', version: '1.2', build: 1, artifactPath: null });
    const check = validateBuildManifest(manifest);
    assert.equal(check.verdict, 'INCOMPLETE');
    assert.match(check.reasons.join(' '), /working tree tidak bersih/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a manifest with no artifact hash is incomplete, not silently valid', () => {
  const dir = repo();
  try {
    const manifest = createBuildManifest({ projectRoot: dir, releaseId: 'r', version: '1.2', build: 1 });
    const check = validateBuildManifest(manifest);
    assert.equal(check.verdict, 'INCOMPLETE');
    assert.match(check.reasons.join(' '), /artefak build tidak di-hash/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('file manifest hash is stable and detects tampering', () => {
  const dir = repo();
  try {
    const manifest = createBuildManifest({ projectRoot: dir, releaseId: 'r', version: '1.2', build: 1 });
    const reordered = [...manifest.files].reverse();
    assert.equal(manifestHash(reordered), manifest.file_manifest_sha256);
    const tampered = { ...manifest, files: manifest.files.map((file, index) => index === 0 ? { ...file, sha256: 'f'.repeat(64) } : file) };
    const check = validateBuildManifest(tampered);
    assert.match(check.reasons.join(' '), /tidak cocok dengan daftar berkas/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writing a manifest into the audited source tree is refused', () => {
  const dir = repo();
  try {
    assert.throws(
      () => writeBuildManifest({ schema: 2 }, join(dir, 'release-manifest.json'), { projectRoot: dir }),
      /menolak menulis manifest build/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
