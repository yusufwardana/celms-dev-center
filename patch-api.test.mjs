import { verificationInputs } from './patch-validation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { generateKeyPairSync } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createServer } from './server.mjs';
import { captureBaseline } from './patch-builder.mjs';
test('patch API authenticates writes, rechecks candidate and downloads a ZIP', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'patch-api-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, 'project'),
    data = path.join(root, 'patches');
  await mkdir(path.join(project, 'app'), { recursive: true });
  await writeFile(path.join(project, 'composer.json'), '{}');
  await writeFile(path.join(project, 'composer.lock'), '{}');
  await writeFile(path.join(project, 'app/Test.php'), 'old');
  await captureBaseline({
    sourceRoot: project,
    outputRoot: path.join(data, 'baselines'),
    id: 'fixture',
    version: '1.0.0',
  });
  await writeFile(path.join(project, 'app/Test.php'), 'new');
  const key = path.join(root, 'key.pem');
  await writeFile(
    key,
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      type: 'pkcs8',
      format: 'pem',
    }),
  );
  const server = createServer({
    projectPath: project,
    env: { CELMS_PATCH_DATA: data, CELMS_PATCH_PRIVATE_KEY: key },
  });
  server.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => new Promise((r) => server.close(r)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = (await (await fetch(base + '/api/session')).json()).token;
  const post = (url, body, authorized = true) =>
    fetch(base + url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authorized ? { 'X-Dev-Token': token } : {}),
      },
      body: JSON.stringify(body),
    });
  assert.equal((await post('/api/patch/build', {}, false)).status, 403);
  const state = await (await fetch(base + '/api/patch')).json();
  assert.equal(state.baselines.length, 1);
  assert.equal(state.keyConfigured, true);
  const report = await (await post('/api/patch/inspect', { baselineId: 'fixture' })).json();
  assert.equal(report.ready, true);
  await writeFile(path.join(project, 'app/Test.php'), 'changed after preview');
  assert.equal(
    (
      await post('/api/patch/build', {
        baselineId: 'fixture',
        version: '1.0.1',
        expectedDigest: report.candidateDigest,
      })
    ).status,
    400,
  );
  const fresh = await (await post('/api/patch/inspect', { baselineId: 'fixture' })).json();
  await mkdir(path.join(data, 'test-runs'), { recursive: true });
  await writeFile(
    path.join(data, 'test-runs', fresh.candidateDigest + '.json'),
    JSON.stringify({
      candidateDigest: fresh.candidateDigest,
      status: 'passed',
      inputsDigest: await verificationInputs(project),
    }),
  );
  const response = await post('/api/patch/build', {
    baselineId: 'fixture',
    version: '1.0.1',
    expectedDigest: fresh.candidateDigest,
  });
  assert.equal(response.status, 201);
  const built = await response.json();
  const beforeObservation = await (await fetch(base + '/api/patch')).json();
  assert.equal(beforeObservation.packages[0].status, 'built_not_installed');
  await captureBaseline({
    sourceRoot: project,
    outputRoot: path.join(data, 'baselines'),
    id: 'observed',
    version: '1.0.1',
    origin: 'hosting snapshot',
    evidence: {
      source: 'cPanel read-only',
      observedAt: new Date().toISOString(),
      baselineVerification: true,
      persistentVersion: true,
    },
  });
  const confirmed = await (await fetch(base + '/api/patch')).json();
  assert.equal(confirmed.packages[0].status, 'installed_verified');
  assert.equal(confirmed.packages[0].installation.baselineId, 'observed');
  const download = await fetch(base + '/api/patch/download/' + built.id);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'application/zip');
  assert.equal((await post('/api/patch/inspect', { baselineId: '../escape' })).status, 400);
  assert.equal(
    (
      await post('/api/patch/baseline', {
        id: 'outside',
        source: project,
        version: '1.0.0',
      })
    ).status,
    400,
  );
});

test('hosting capture is authenticated, asynchronous and rejects duplicate work', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'capture-api-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'composer.json'), '{}');
  let release;
  let calls = 0;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const server = createServer({
    projectPath: root,
    env: { CELMS_PATCH_DATA: path.join(root, 'data') },
    captureHostingOverride: async (progress) => {
      calls++;
      progress(50, 100);
      await pending;
      return { id: 'observed' };
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { token } = await (await fetch(base + '/api/session')).json();
  const post = (authorized) =>
    fetch(base + '/api/patch/capture-hosting', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authorized ? { 'X-Dev-Token': token } : {}),
      },
      body: '{}',
    });
  assert.equal((await post(false)).status, 403);
  assert.equal((await post(true)).status, 202);
  assert.equal((await post(true)).status, 409);
  let state = await (await fetch(base + '/api/patch')).json();
  assert.equal(state.hostingCapture.running, true);
  assert.equal(state.hostingCapture.progress.done, 50);
  release();
  for (let i = 0; i < 10; i++) {
    state = await (await fetch(base + '/api/patch')).json();
    if (!state.hostingCapture.running) break;
  }
  assert.equal(state.hostingCapture.result.id, 'observed');
  assert.equal(calls, 1);
});
