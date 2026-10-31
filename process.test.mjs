import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProcessRunner } from './process.mjs';

function workspace(t, files = { 'composer.json': '{}' }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'celms-process-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('child-tree cancellation kills a long-running PHP process quickly', async t => {
  const runner = new ProcessRunner(workspace(t));
  const started = Date.now();
  const job = runner.start({ command: process.execPath, args: ['-e', 'setInterval(() => {}, 1000)'], timeoutMs: 20000, category: 'child-tree' });
  assert.ok(job.child.pid > 0);
  const result = await runner.cancel(job.id, 'test');
  assert.equal(result.killed, true);
  assert.ok(Date.now() - started < 15000, 'cancel takes too long');
  assert.ok(!runner.isOwned(result.pid ?? -1));
});

test('managed server refuses a busy port and never adopts foreign owners', async t => {
  const dir = workspace(t);
  const occupied = net.createServer();
  await new Promise(resolve => occupied.listen(0, '127.0.0.1', resolve));
  const port = occupied.address().port;
  const runner = new ProcessRunner(dir);
  const busy = await runner.startManagedServer(port, '127.0.0.1', process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  assert.equal(busy.status, 'port_busy');
  const foreignProcess = process.pid;
  assert.equal(runner.isOwned(foreignProcess), false);
  await new Promise(resolve => occupied.close(resolve));
});

test('arbitrary shell fragments are never executed as a command', t => {
  const runner = new ProcessRunner(workspace(t));
  assert.throws(() => runner.start({ command: 'php -m; calc', args: [], timeoutMs: 1000 }), /executable/);
  assert.throws(() => runner.start({ command: process.execPath, args: ['a', 1], timeoutMs: 1000 }), /argument/);
  assert.throws(() => runner.start({ command: process.execPath, args: ['ok'], timeoutMs: 5 }), /timeout/);
});
