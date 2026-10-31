import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { createServer } from './server.mjs';

test('API tasks and audit survive server restart with explicit persistence', async t => {
  const dir = mkdtempSync(path.join(process.env.TMPDIR || process.env.TEMP, 'celms-api-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let server;
  const start = async () => {
    server = createServer({ projectPath: 'D:/Project/celms-prod', dataDirectory: dir });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${server.address().port}`;
  };
  let base = await start();
  t.after(() => new Promise(resolve => server.close(resolve)));
  const { token } = await (await fetch(base + '/api/session')).json();
  await fetch(base + '/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dev-Token': token }, body: JSON.stringify({ action: 'diagnose' }) });
  let jobs;
  for (let i = 0; i < 50; i++) {
    jobs = await (await fetch(base + '/api/jobs')).json();
    if (jobs[0].status !== 'running') break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(jobs[0].status, 'success');
  await new Promise(resolve => server.close(resolve));
  base = await start();
  const restored = await (await fetch(base + '/api/jobs')).json();
  assert.equal(restored[0]?.id, jobs[0].id);
  assert.equal(restored[0]?.status, 'success');
  const audit = await (await fetch(base + '/api/audit')).json();
  assert.deepEqual(audit.map(item => item.event), ['started', 'finished']);
});
