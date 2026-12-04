import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { captureBaseline } from './patch-builder.mjs';
import { workspaceEvidence } from './workspace-evidence.mjs';
test('workspace compares full code hashes and retains snapshot freshness separately', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'workspace-evidence-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, 'project'),
    data = path.join(root, 'data');
  await mkdir(path.join(project, 'app'), { recursive: true });
  await writeFile(path.join(project, 'app/Test.php'), 'old');
  assert.equal(
    (await workspaceEvidence({ projectRoot: project, dataRoot: data })).comparison.state,
    'unknown',
  );
  await captureBaseline({
    sourceRoot: project,
    outputRoot: path.join(data, 'baselines'),
    id: 'hosting',
    version: '1.1.1',
    evidence: { source: 'cPanel read-only', observedAt: '2026-11-01T00:00:00Z' },
  });
  const same = await workspaceEvidence({
    projectRoot: project,
    dataRoot: data,
    now: new Date('2026-11-02T01:00:00Z'),
  });
  assert.equal(same.comparison.state, 'match');
  assert.equal(same.hosting.stale, true);
  assert.equal(same.hosting.version, '1.1.1');
  await writeFile(path.join(project, 'app/Test.php'), 'new');
  assert.equal(
    (await workspaceEvidence({ projectRoot: project, dataRoot: data })).comparison.state,
    'different',
  );
});
