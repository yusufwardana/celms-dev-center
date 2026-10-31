// Provenance tests: real ZIP (built by python zipfile), real temp git repo, no network.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auditReleaseProvenance, findFileInHistory } from './release-provenance.mjs';

const FILES = {
  'composer.json': '{"name":"celms/app"}\n',
  'composer.lock': '{"lock":true}\n',
  'config/version.php': '<?php return ["app" => "1.1"];\n',
  'public/index.php': '<?php echo "ok";\n',
  'routes/web.php': '<?php // routes\n',
};

function makeZip(dir, files) {
  const zipPath = join(dir, 'release.zip');
  const script = [
    'import sys, zipfile',
    'z = zipfile.ZipFile(sys.argv[1], "w")',
    'for name in sys.argv[2:]:',
    '    z.write(name, "application/" + name.split(sys.argv[2].split("/")[-1])[0].replace("\\\\", "/"))',
    'z.close()',
  ];
  // build entries deterministically without relying on path juggling
  const py = [
    'import sys, zipfile, os',
    'zip_path = sys.argv[1]',
    'root = sys.argv[2]',
    'z = zipfile.ZipFile(zip_path, "w")',
    'for base, _, names in os.walk(root):',
    '    for name in names:',
    '        full = os.path.join(base, name)',
    '        rel = os.path.relpath(full, root).replace(os.sep, "/")',
    '        z.write(full, "application/" + rel)',
    'z.close()',
  ].join('\n');
  const appDir = join(dir, 'application');
  for (const [name, content] of Object.entries(files)) {
    const target = join(appDir, name);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, content);
  }
  execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', py, zipPath, appDir]);
  return zipPath;
}

function makeRepo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'celms-git-'));
  execFileSync('git', ['-C', dir, 'init', '-q']);
  execFileSync('git', ['-C', dir, 'config', 'user.email', 't@example.test']);
  execFileSync('git', ['-C', dir, 'config', 'user.name', 'test']);
  for (const [name, content] of Object.entries(files)) {
    const target = join(dir, name);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, content);
  }
  execFileSync('git', ['-C', dir, 'add', '-A']);
  execFileSync('git', ['-C', dir, 'commit', '-q', '-m', 'baseline']);
  return dir;
}

function manifestFor(zipName, zipPath, files) {
  const content = readFileSync(zipPath);
  return {
    artifact: {
      name: zipName,
      bytes: content.length,
      sha256: createHash('sha256').update(content).digest('hex'),
    },
    files: Object.keys(files).map((file) => ({ path: file })),
  };
}

test('artifact checksum is recomputed and 5/5 history match yields VERIFIED', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'celms-prov-'));
  try {
    const zip = makeZip(dir, FILES);
    const repo = makeRepo(FILES);
    const manifest = manifestFor('release.zip', zip, FILES);
    const audit = await auditReleaseProvenance({ releaseDir: dir, repoPath: repo, manifest });
    assert.equal(audit.artifact.checksum, 'verified');
    assert.equal(audit.verdict, 'VERIFIED');
    assert.equal(audit.files.length, 5);
    assert.equal(audit.files.every((file) => file.historyStatus === 'found'), true);
    assert.equal(audit.commitCandidates.length, 1);
    rmSync(repo, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a file absent from git history keeps the verdict PARTIAL and names the gap', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'celms-prov-'));
  try {
    const zip = makeZip(dir, FILES);
    const partial = { ...FILES };
    delete partial['composer.json'];
    const repo = makeRepo(partial);
    const manifest = manifestFor('release.zip', zip, FILES);
    const audit = await auditReleaseProvenance({ releaseDir: dir, repoPath: repo, manifest });
    assert.equal(audit.artifact.checksum, 'verified');
    assert.equal(audit.verdict, 'PARTIAL');
    assert.equal(audit.provenCommit, null);
    const missing = audit.files.find((file) => file.path === 'composer.json');
    assert.equal(missing.historyStatus, 'absent');
    rmSync(repo, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a checksum mismatch blocks provenance instead of reporting PARTIAL', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'celms-prov-'));
  try {
    const zip = makeZip(dir, FILES);
    const repo = makeRepo(FILES);
    const manifest = manifestFor('release.zip', zip, FILES);
    manifest.artifact.sha256 = 'f'.repeat(64);
    const audit = await auditReleaseProvenance({ releaseDir: dir, repoPath: repo, manifest });
    assert.equal(audit.artifact.checksum, 'mismatch');
    assert.equal(audit.verdict, 'BLOCKED');
    rmSync(repo, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a manifest without an artifact is BLOCKED, never a silent pass', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'celms-prov-'));
  try {
    const audit = await auditReleaseProvenance({ releaseDir: dir, repoPath: dir, manifest: { artifact: null } });
    assert.equal(audit.verdict, 'BLOCKED');
    assert.match(audit.reasons.join(' '), /artefak ZIP/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CRLF in the repository does not hide an identical file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'celms-crlf-'));
  try {
    const crlf = FILES['routes/web.php'].replace(/\n/g, '\r\n');
    const repo = makeRepo({ ...FILES, 'routes/web.php': crlf });
    const digest = createHash('sha256').update(FILES['routes/web.php']).digest('hex');
    const found = await findFileInHistory({ repoPath: repo, filePath: 'routes/web.php', expectedSha: digest });
    assert.equal(found.status, 'found');
    rmSync(repo, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sampling scope is stated explicitly in the result', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'celms-prov-'));
  try {
    const zip = makeZip(dir, FILES);
    const repo = makeRepo(FILES);
    const audit = await auditReleaseProvenance({ releaseDir: dir, repoPath: repo, manifest: manifestFor('release.zip', zip, FILES) });
    assert.equal(audit.sampling.files, 5);
    assert.equal(audit.sampling.zipEntries >= 5, true);
    assert.match(audit.sampling.note, /bukan bukti seluruh deployment/);
    rmSync(repo, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
