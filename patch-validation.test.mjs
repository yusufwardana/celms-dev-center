import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateCandidate, validationEvidence } from './patch-validation.mjs';
test('validation refuses an unsafe DB configuration and binds success to candidate bytes', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'validate-patch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'app'));
  await writeFile(path.join(root, 'app/Test.php'), 'old');
  await writeFile(
    path.join(root, 'phpunit.xml.dist'),
    '<env name="DB_DATABASE" value="production"/>',
  );
  await assert.rejects(
    validateCandidate({
      sourceRoot: root,
      outputRoot: path.join(root, 'evidence'),
      run: async () => {
        throw new Error('must not run');
      },
    }),
    /terisolasi/,
  );
  const config = [
    ['APP_ENV', 'testing'],
    ['DB_CONNECTION', 'mysql'],
    ['DB_HOST', '127.0.0.1'],
    ['DB_PORT', '13308'],
    ['DB_DATABASE', 'celms_auth_test'],
    ['DB_USERNAME', 'celms_local_user'],
  ]
    .map(([name, value]) => `<env name="${name}" value="${value}" force="true"/>`)
    .join('\n');
  await writeFile(path.join(root, 'phpunit.xml.dist'), config + '<server name="DB_DATABASE" value="production"/>');
  await assert.rejects(validateCandidate({ sourceRoot: root, outputRoot: path.join(root, 'evidence'), run: async () => { throw new Error('must not run'); } }), /Override server/);
  await writeFile(path.join(root, 'phpunit.xml.dist'), config + '<env name="DB_PASSWORD" value="legacy" force="true"/>');
  await assert.rejects(validateCandidate({ sourceRoot: root, outputRoot: path.join(root, 'evidence'), run: async () => { throw new Error('must not run'); } }), /DB_PASSWORD/);
  await writeFile(path.join(root, 'phpunit.xml.dist'), config);
  const evidence = await validateCandidate({
    sourceRoot: root,
    outputRoot: path.join(root, 'evidence'),
    run: async () => ({
      code: 0,
      output: 'Tests: 10, Assertions: 20, Skipped: 2.',
    }),
  });
  assert.equal(evidence.status, 'passed');
  assert.equal(
    (await validationEvidence(path.join(root, 'evidence'), evidence.candidateDigest)).status,
    'passed',
  );
  const changed = await validateCandidate({
    sourceRoot: root,
    outputRoot: path.join(root, 'evidence'),
    run: async () => {
      await writeFile(path.join(root, 'app/Test.php'), 'new');
      return { code: 0, output: 'OK (10 tests)' };
    },
  });
  assert.equal(changed.status, 'failed');
  assert.equal(changed.sourceChanged, true);
});
