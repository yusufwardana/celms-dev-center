import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from './server.mjs';

test('allowed diagnostic task executes PHP and records real output', async t => {
  const server = createServer({ projectPath: 'D:/Project/celms-prod' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { token } = await (await fetch(base + '/api/session')).json();
  const response = await fetch(base + '/api/jobs', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dev-Token': token },
    body: JSON.stringify({ action: 'diagnose' }),
  });
  assert.equal(response.status, 202);
  let jobs;
  for (let attempt = 0; attempt < 50; attempt++) {
    jobs = await (await fetch(base + '/api/jobs')).json();
    if (jobs[0].status !== 'running') break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(jobs[0].status, 'success');
  assert.equal(jobs[0].exitCode, 0);
  assert.match(jobs[0].output, /PHP Modules/);
});
