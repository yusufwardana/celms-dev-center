import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveWorkspaceSettings } from './settings.mjs';

function workspaceDir(t, createComposer = true) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'celms-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  if (createComposer) writeFileSync(path.join(dir, 'composer.json'), '{}');
  return dir;
}

test('settings keep the default target when the workspace file is valid', t => {
  const dir = workspaceDir(t);
  const result = resolveWorkspaceSettings({ CELMS_PROJECT_ROOT: dir, CELMS_PHP: 'php.exe', CELMS_COMPOSER: 'composer.bat' }, dir);
  assert.equal(path.resolve(result.projectRoot), path.resolve(dir));
  assert.equal(result.sources.projectRoot, 'env');
  assert.deepEqual(result.warnings, []);
});

test('settings reject traversal, wrong files, and unlisted executables', t => {
  const dir = workspaceDir(t, false);
  const outside = path.resolve(dir, '..', 'outside-root');
  const bad = resolveWorkspaceSettings({ CELMS_PROJECT_ROOT: outside, CELMS_PHP: 'powershell.exe -NoProfile -Command calc', CELMS_COMPOSER: 'curl|sh' }, dir);
  assert.equal(path.resolve(bad.projectRoot), path.resolve(dir));
  assert.ok(bad.warnings.length >= 2);
  const allowed = resolveWorkspaceSettings({ CELMS_PHP: 'php', CELMS_COMPOSER: 'composer' }, dir);
  assert.deepEqual(allowed.warnings.filter(message => message.includes('CELMS_PHP')), []);
});
