import test from 'node:test';
import assert from 'node:assert/strict';
import { assertTestServer, testDatabase, ensureTestListener, waitForProcessExit, ownsDataDirectory } from './test-database.mjs';

test('managed test instance identity requires both dedicated port and owned data directory', () => {
  const root = 'C:/Users/Test/CELMS-Dev-Center/mysql-test/data';
  assert.doesNotThrow(() => assertTestServer({ port: 13308, datadir: root + '/' }, root));
  assert.throws(() => assertTestServer({ port: 3307, datadir: root }, root), /MySQL lain/);
  assert.throws(() => assertTestServer({ port: 13308, datadir: 'D:/Project/celms-prod-private/mysql-data' }, root), /MySQL lain/);
  assert.equal(testDatabase.database, 'celms_auth_test');
  assert.equal(testDatabase.host, '127.0.0.1');
});

test('automatically starts a stopped instance and waits for readiness without restarting a healthy instance', async () => {
  let listening = false, starts = 0;
  await ensureTestListener({ isOpen: async () => listening, start: async () => { starts++; listening = true; }, delay: async () => {} });
  assert.equal(starts, 1);
  await ensureTestListener({ isOpen: async () => listening, start: async () => { starts++; }, delay: async () => {} });
  assert.equal(starts, 1);
});

test('failed startup stops validation with an actionable error', async () => {
  let attempts = 0;
  await assert.rejects(ensureTestListener({ isOpen: async () => { attempts++; return false; }, start: async () => {}, delay: async () => {}, attempts: 2 }), /server-error.log/);
  assert.equal(attempts, 3);
});

test('restart waits for the previous process to release its data files', async () => {
  let checks = 0, waits = 0;
  await waitForProcessExit({ isAlive: () => ++checks < 3, delay: async () => { waits++; } });
  assert.equal(waits, 2);
  await assert.rejects(waitForProcessExit({ isAlive: () => true, delay: async () => {}, attempts: 2 }), /shutdown/);
});

test('stale PIDs must belong to the owned MySQL directory before waiting', () => {
  assert.equal(ownsDataDirectory('mysqld.exe "--datadir=C:\\Users\\Test User\\mysql-test\\data" --port=13308', 'C:/Users/Test User/mysql-test/data'), true);
  assert.equal(ownsDataDirectory('mysqld.exe --datadir=D:\\production --port=13308', 'C:/Users/Test/mysql-test/data'), false);
  assert.equal(ownsDataDirectory('mysqld.exe --datadir=C:\\test-other --port=13308', 'C:/test'), false);
});
