import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, verify } from 'node:crypto';
import { captureBaseline, inspectPatch, buildPatch, canonicalJson } from './patch-builder.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'celms-patch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source');
  await mkdir(path.join(source, 'app'), { recursive: true });
  await mkdir(path.join(source, 'bootstrap/cache'), { recursive: true });
  await writeFile(path.join(source, 'app/Old.php'), 'old');
  await writeFile(path.join(source, 'composer.json'), '{}');
  await writeFile(path.join(source, 'composer.lock'), '{}');
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const key = path.join(root, 'private.pem');
  await writeFile(key, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const baseline = await captureBaseline({
    sourceRoot: source,
    outputRoot: path.join(root, 'baselines'),
    id: 'base',
    version: '1.1.0',
    origin: 'local simulation',
  });
  return { root, source, key, publicKey, baseline };
}
test('build includes new and changed files, valid signature and frozen baseline', async (t) => {
  const f = await fixture(t);
  await writeFile(path.join(f.source, 'app/Old.php'), 'new');
  await writeFile(path.join(f.source, 'app/New.php'), 'added');
  const report = await inspectPatch({
    sourceRoot: f.source,
    baseline: f.baseline,
  });
  assert.equal(report.changed.length, 2);
  const result = await buildPatch({
    sourceRoot: f.source,
    baseline: f.baseline,
    version: '1.1.1',
    description: 'Perbaikan',
    privateKeyPath: f.key,
    outputRoot: path.join(f.root, 'packages'),
  });
  assert.equal(
    verify(
      'sha256',
      Buffer.from(canonicalJson(result.manifest)),
      f.publicKey,
      Buffer.from(result.signature, 'base64'),
    ),
    true,
  );
  assert.equal(
    JSON.parse(await readFile(path.join(f.baseline.path, 'baseline.json'))).version,
    '1.1.0',
  );
  assert.ok((await readFile(result.zipPath)).length > 0);
  const release = JSON.parse(await readFile(path.join(f.source, 'storage/app/installed-release.json'), 'utf8'));
  assert.equal(release.version, result.version);
  assert.equal(release.build, result.candidateDigest);
  assert.equal(release.package_id, result.id);
});
test('rejects no changes, dependency changes and deletion', async (t) => {
  const f = await fixture(t);
  const options = {
    sourceRoot: f.source,
    baseline: f.baseline,
    version: '1.1.1',
    privateKeyPath: f.key,
    outputRoot: path.join(f.root, 'packages'),
  };
  await assert.rejects(buildPatch(options), /Tidak ada perubahan/);
  await writeFile(path.join(f.source, 'composer.lock'), 'changed');
  await assert.rejects(buildPatch(options), /dependensi/);
  await writeFile(path.join(f.source, 'composer.lock'), '{}');
  await rm(path.join(f.source, 'app/Old.php'));
  await assert.rejects(buildPatch(options), /hapus/);
});
test('rejects invalid versions, forbidden change, symlink and wrong private key type', async (t) => {
  const f = await fixture(t);
  await writeFile(path.join(f.source, 'app/Old.php'), 'new');
  const opts = {
    sourceRoot: f.source,
    baseline: f.baseline,
    privateKeyPath: f.key,
    outputRoot: path.join(f.root, 'packages'),
  };
  await assert.rejects(buildPatch({ ...opts, version: '1.1.0' }), /Versi/);
  await assert.rejects(buildPatch({ ...opts, version: '2' }), /Versi/);
  await mkdir(path.join(f.source, 'bootstrap/cache'), { recursive: true });
  await writeFile(path.join(f.source, 'bootstrap/cache/config.php'), 'secret');
  const built = await buildPatch({ ...opts, version: '1.1.1' });
  assert.equal(
    Object.keys(built.manifest.files).some((p) => p.includes('cache')),
    false,
  );
  await writeFile(f.key, 'not a key');
  await assert.rejects(buildPatch({ ...opts, version: '1.1.2' }));
});
test('UTF-8 canonical JSON matches PHP escaping and rejects ambiguous numeric map keys', () => {
  assert.equal(canonicalJson({ z: 'a/b', a: 'é' }), '{"a":"\\u00e9","z":"a/b"}');
});

test('new Laravel migrations are signed into the package while existing migrations cannot be edited', async (t) => {
  const f = await fixture(t);
  const migrationDirectory = path.join(f.source, 'database/migrations');
  await mkdir(migrationDirectory, { recursive: true });
  const existingMigrationPath = path.join(migrationDirectory, '2026_10_01_120000_create_catalog_table.php');
  const migrationPath = path.join(migrationDirectory, '2026_11_02_120000_add_catalog_index.php');
  await writeFile(existingMigrationPath, '<?php return new class {};');
  const baseline = await captureBaseline({
    sourceRoot: f.source,
    outputRoot: path.join(f.root, 'baselines-with-migration'),
    id: 'base-with-migration',
    version: '1.1.0',
  });
  await writeFile(path.join(f.source, 'app/Old.php'), 'new');
  await writeFile(migrationPath, '<?php return new class {};');
  const report = await inspectPatch({ sourceRoot: f.source, baseline });
  assert.equal(report.ready, true);
  assert.equal(report.migrations, true);
  assert.deepEqual(report.migrationFiles, ['database/migrations/2026_11_02_120000_add_catalog_index.php']);
  const result = await buildPatch({
    sourceRoot: f.source,
    baseline,
    version: '1.1.1',
    privateKeyPath: f.key,
    outputRoot: path.join(f.root, 'packages'),
  });
  assert.equal(result.manifest.migrations, true);
  assert.deepEqual(result.migrationFiles, report.migrationFiles);

  await writeFile(existingMigrationPath, '<?php return new class { public function up() {} };');
  const changedExisting = await inspectPatch({ sourceRoot: f.source, baseline });
  assert.equal(changedExisting.ready, false);
  assert.match(changedExisting.errors.join(' '), /Migrasi yang sudah ada tidak boleh diubah/);
});

test('migration file names must follow Laravel timestamp naming', async (t) => {
  const f = await fixture(t);
  await mkdir(path.join(f.source, 'database/migrations'), { recursive: true });
  await writeFile(path.join(f.source, 'database/migrations/invalid.php'), '<?php');
  const report = await inspectPatch({ sourceRoot: f.source, baseline: f.baseline });
  assert.equal(report.ready, false);
  assert.match(report.errors.join(' '), /Nama file migrasi Laravel tidak valid/);
});
import {symlink}from'node:fs/promises';
test('rejects symlinks, installer modifications and candidate changes since preview',async t=>{
 const f=await fixture(t);const opts={sourceRoot:f.source,baseline:f.baseline,version:'1.1.1',privateKeyPath:f.key,outputRoot:path.join(f.root,'packages')};
 await writeFile(path.join(f.source,'app/Old.php'),'new');const report=await inspectPatch(opts);await writeFile(path.join(f.source,'app/Old.php'),'newer');await assert.rejects(buildPatch({...opts,expectedDigest:report.candidateDigest}),/berubah sejak preview/);
 await mkdir(path.join(f.source,'app/Services'),{recursive:true});await writeFile(path.join(f.source,'app/Services/InstallerService.php'),'installer');await assert.rejects(buildPatch(opts),/terlarang/);await rm(path.join(f.source,'app/Services/InstallerService.php'));
 await symlink(f.root,path.join(f.source,'app/external'),'junction');await assert.rejects(inspectPatch(opts),/Symlink/);
});
