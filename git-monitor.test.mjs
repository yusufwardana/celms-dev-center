import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { commitMonitor, parseStatus } from './git-monitor.mjs';

test('status preserves renamed paths with spaces and distinguishes staging', () => {
  const files = parseStatus('R  new name.php\0old name.php\0 M modified.php\0?? new.js\0');
  assert.equal(files[0].original, 'old name.php');
  assert.equal(files[0].staged, true);
  assert.equal(files[0].unstaged, false);
  assert.equal(files[1].unstaged, true);
  assert.equal(files[2].staged, false);
});

test('reports clean history, working changes, and root commit details without returning file contents', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'celms-git-monitor-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = args => execFileSync('git', ['-C', root, ...args], { windowsHide: true, encoding: 'utf8' });
  git(['init']); git(['config', 'user.name', 'Monitor test']); git(['config', 'user.email', 'monitor@example.test']);
  await writeFile(path.join(root, 'versions.mjs'), 'private test content');
  git(['add', '.']); git(['commit', '-m', 'fix: synchronize release version']);
  const clean = await commitMonitor(root);
  assert.equal(clean.clean, true);
  assert.equal(clean.commits[0].subject, 'fix: synchronize release version');
  const detail = await commitMonitor(root, clean.commits[0].id);
  assert.equal(detail.detail.files[0].path, 'versions.mjs');
  assert.equal(detail.detail.files[0].area, 'Logika aplikasi');
  await writeFile(path.join(root, 'versions.mjs'), 'changed private test content');
  await writeFile(path.join(root, 'new file.js'), 'another private test content');
  const changed = await commitMonitor(root);
  assert.equal(changed.files.length, 2);
  assert.equal(changed.clean, false);
  assert.ok(!JSON.stringify(changed).includes('private test content'));
  assert.ok(!JSON.stringify(detail).includes('private test content'));
  await assert.rejects(commitMonitor(root, '--all'), /ID commit/);
});
