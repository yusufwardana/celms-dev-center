import test from 'node:test';
import assert from 'node:assert/strict';
import { ProcessDispatcher, parseTasklistCsv, validateWorkerResult, isTargetProcess, MAX_PARALLEL } from './process-dispatcher.mjs';

const csv = `"Image Name","PID","Session Name","Session#","Mem Usage"\r\n"node.exe","100","Console","1","10.000 K"\r\n"php.exe","101","Console","1","9.000 K"\r\n"mysqld.exe","102","Services","0","50.000 K"\r\n"explorer.exe","200","Console","1","30.000 K"\r\n"bogus","NaN","Console","1","1 K"`;

test('parse tasklist CSV, filter target, tolak baris rusak', () => {
  const rows = parseTasklistCsv(csv);
  assert.equal(rows.length, 4);
  assert.ok(isTargetProcess(rows[0]));
  assert.ok(isTargetProcess(rows[2]));
  assert.equal(isTargetProcess(rows[3]), false);
});

test('seed PID tidak spawn ulang, hanya proses baru dideteksi', async () => {
  const calls = [];
  const d = new ProcessDispatcher({ spawnWorker: async pid => { calls.push(pid); return { summary: `ok ${pid}` }; } });
  d.markSeed([{ image: 'node.exe', pid: 100 }]);
  const out = await d.pollOnce({ list: async () => ({ ok: true, rows: parseTasklistCsv(csv) }) });
  assert.ok(out.ok);
  assert.deepEqual(out.fresh.map(p => p.pid).sort((a, b) => a - b), [101, 102]);
  assert.deepEqual(calls.sort((a, b) => a - b), [101, 102]);
  const repeat = await d.pollOnce({ list: async () => ({ ok: true, rows: parseTasklistCsv(csv) }) });
  assert.equal(repeat.fresh.length, 0);
  assert.equal(calls.length, 2);
});

test('cap 4 paralel: kelebihan masuk antre, tugas dependen urut via antrian', async () => {
  assert.equal(MAX_PARALLEL, 4);
  let concurrent = 0;
  let peak = 0;
  const d = new ProcessDispatcher({
    maxParallel: 4,
    spawnWorker: async pid => {
      concurrent++;
      peak = Math.max(peak, concurrent);
      await new Promise(r => setTimeout(r, 30));
      concurrent--;
      return { summary: `worker ${pid}` };
    },
  });
  const procs = [1, 2, 3, 4, 5, 6].map(pid => ({ image: 'node.exe', pid }));
  const outcomes = await d.dispatch(procs);
  const done = outcomes.filter(o => o.status === 'done').length;
  const queued = outcomes.filter(o => o.reason === 'cap penuh, masuk antre').length;
  assert.equal(done, 4);
  assert.equal(queued, 2);
  assert.ok(peak <= 4, `peak ${peak} melebihi cap`);
  assert.ok(d.queuedCount >= 0);
});

test('dependen urut: dispatch serial pid kecil dulu', async () => {
  const order = [];
  const d = new ProcessDispatcher({ maxParallel: 4, spawnWorker: async pid => { order.push(pid); return { summary: 'ok' }; } });
  await d.dispatch([{ image: 'php.exe', pid: 300 }, { image: 'php.exe', pid: 100 }, { image: 'php.exe', pid: 200 }]);
  assert.deepEqual(order, [100, 200, 300]);
});

test('skema output validasi tolak hasil rusak', () => {
  assert.equal(validateWorkerResult({ pid: 1, image: 'node.exe', status: 'done', summary: 'ok' }).ok, true);
  const bad = validateWorkerResult({ pid: -5, image: '', status: 'ngaco', summary: 42 });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length >= 3);
});

test('worker gagal catat failed, bukan crash dispatcher', async () => {
  const d = new ProcessDispatcher({ spawnWorker: async () => { throw new Error('boom'); } });
  const out = await d.dispatch([{ image: 'node.exe', pid: 999 }]);
  assert.equal(out[0].status, 'failed');
  assert.match(out[0].summary, /boom/);
});

test('poll gagal list kembalikan error tanpa dispatch', async () => {
  const d = new ProcessDispatcher({ spawnWorker: async () => ({ summary: 'x' }) });
  const out = await d.pollOnce({ list: async () => ({ ok: false, error: 'tasklist gagal', rows: [] }) });
  assert.equal(out.ok, false);
  assert.equal(out.dispatched.length, 0);
});
