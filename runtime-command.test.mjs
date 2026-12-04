import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { resolveRuntimeCommand } from './runtime-command.mjs';
test('Composer Windows runs through PHP without a shell or batch interpolation', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'composer-runtime-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'composer.phar'), 'fixture');
  const value = resolveRuntimeCommand(path.join(root, 'composer.bat'), ['audit', '--locked'], {
    platform: 'win32',
    php: 'php.exe',
    env: {},
  });
  assert.equal(value.command, 'php.exe');
  assert.deepEqual(value.args, [path.join(root, 'composer.phar'), 'audit', '--locked']);
  assert.deepEqual(resolveRuntimeCommand('git', ['status'], { platform: 'win32' }), {
    command: 'git',
    args: ['status'],
  });
});
import { classifyDiagnostic } from './runtime-command.mjs';
test('an audit with advisory findings is distinguished from a command failure', () => {
  assert.equal(
    classifyDiagnostic(
      'audit',
      1,
      'Perintah berjalan…\n' + JSON.stringify({ advisories: { package: [{ title: 'issue' }] } }),
    ).status,
    'attention',
  );
  assert.equal(classifyDiagnostic('audit', 1, 'fatal error').status, 'failed');
  assert.equal(classifyDiagnostic('routes', 1, '{}').status, 'failed');
  assert.equal(classifyDiagnostic('diagnose', 0, 'ok').status, 'success');
});
