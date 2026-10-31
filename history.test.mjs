import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { HistoryStore } from './history.mjs';

function directory(t) {
  const dir = mkdtempSync(path.join(process.env.TMPDIR || process.env.TEMP, 'celms-history-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('persists tasks and audit across restart, recovering active jobs honestly', t => {
  const dir = directory(t);
  const store = new HistoryStore(dir, value => value.replaceAll('private-value', '[REDACTED]'));
  store.record({ id: 'job1', action: 'diagnose', status: 'running', output: 'private-value', startedAt: new Date().toISOString() }, 'started');
  const reopened = new HistoryStore(dir);
  assert.equal(reopened.jobs[0].status, 'interrupted');
  assert.match(reopened.jobs[0].output, /REDACTED/);
  assert.equal(reopened.audit.length, 2);
  assert.equal(reopened.audit[1].event, 'recovered_after_restart');
  assert.ok(!readFileSync(path.join(dir, 'history.json'), 'utf8').includes('private-value'));
});

test('completed tasks remain completed and callers cannot mutate stored state', t => {
  const store = new HistoryStore(directory(t));
  store.record({ id: 'job2', status: 'success', output: 'ok' }, 'finished');
  store.jobs[0].output = 'changed';
  assert.equal(store.jobs[0].output, 'ok');
  assert.equal(store.audit[0].event, 'finished');
});

test('corrupt history is preserved and never silently replaced', t => {
  const dir = directory(t);
  const file = path.join(dir, 'history.json');
  writeFileSync(file, '{invalid');
  assert.throws(() => new HistoryStore(dir), /Riwayat tidak valid/);
  assert.equal(readFileSync(file, 'utf8'), '{invalid');
});
